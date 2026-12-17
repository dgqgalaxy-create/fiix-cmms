import { Response } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../config/prisma';
import { AuthRequest } from '../middlewares/authMiddleware';
import { getFeatureFlags } from '../utils/features';
import {
  dailyReportWindow,
  isDateKey,
  latestReportDate,
  normalizeCutoffHour,
  overlapMinutes,
  shiftLabel,
  shiftOf,
  type DailyReportWindow,
} from '../utils/dailyReportWindow';

const OPEN_STATUSES = ['PENDIENTE', 'EN_PROCESO', 'EN_ESPERA'] as const;
const NOTES_MAX = 8000;

const orderSelect = {
  id: true,
  folio: true,
  title: true,
  status: true,
  priority: true,
  maintenance_type: true,
  machine_stopped: true,
  production_group: true,
  hold_reason: true,
  resolution_notes: true,
  requester_name: true,
  created_at: true,
  started_at: true,
  completed_at: true,
  last_activity_at: true,
  accumulated_time_ms: true,
  asset: { select: { id: true, name: true, internal_code: true, zone: { select: { name: true } } } },
  zone: { select: { id: true, name: true } },
  failure_problem: { select: { name: true } },
  failure_cause: { select: { name: true } },
  failure_remedy: { select: { name: true } },
  assigned_technicians: { select: { id: true, name: true } },
  created_by: { select: { id: true, name: true } },
} as const;

type OrderRow = Awaited<ReturnType<typeof findOrders>>[number];

function findOrders(where: Prisma.WorkOrderWhereInput, take = 300) {
  return prisma.workOrder.findMany({ where, select: orderSelect, orderBy: { created_at: 'asc' }, take });
}

async function readCutoff(): Promise<number> {
  const settings = await prisma.systemSettings.findFirst({ select: { daily_report_cutoff_hour: true } });
  return normalizeCutoffHour(settings?.daily_report_cutoff_hour);
}

function serializeOrder(order: OrderRow, window: DailyReportWindow, now: Date) {
  const minutesBetween = (a: Date | null, b: Date | null) =>
    a && b && b.getTime() >= a.getTime() ? Math.round((b.getTime() - a.getTime()) / 60_000) : null;
  return {
    id: order.id,
    folio: order.folio,
    title: order.title,
    status: order.status,
    priority: order.priority,
    maintenance_type: order.maintenance_type,
    machine_stopped: order.machine_stopped,
    production_group: order.production_group,
    hold_reason: order.hold_reason,
    resolution_notes: order.resolution_notes,
    requester_name: order.requester_name,
    created_at: order.created_at,
    started_at: order.started_at,
    completed_at: order.completed_at,
    asset: order.asset ? { id: order.asset.id, name: order.asset.name, code: order.asset.internal_code } : null,
    // Zona de la OT; si no tiene, la del equipo (el informe se agrupa por zona).
    zone: order.zone?.name ?? order.asset?.zone?.name ?? null,
    problem: order.failure_problem?.name ?? null,
    cause: order.failure_cause?.name ?? null,
    remedy: order.failure_remedy?.name ?? null,
    technicians: order.assigned_technicians.map((t) => t.name),
    created_by: order.created_by?.name ?? null,
    created_shift: shiftOf(window, order.created_at),
    completed_shift: shiftOf(window, order.completed_at),
    /** Minutos desde que se levantó hasta que se empezó a atender. */
    response_min: minutesBetween(order.created_at, order.started_at),
    /** Tiempo de trabajo registrado (cronómetro de la OT). */
    work_min: Math.round(Number(order.accumulated_time_ms ?? 0) / 60_000),
    /** Días abierta (solo si sigue abierta). */
    open_days: OPEN_STATUSES.includes(order.status as (typeof OPEN_STATUSES)[number])
      ? Math.floor((now.getTime() - order.created_at.getTime()) / 86_400_000)
      : null,
    worked_in_window: Boolean(order.last_activity_at && shiftOf(window, order.last_activity_at)),
  };
}

const PRIORITY_RANK: Record<string, number> = { URGENTE: 0, NORMAL: 1, BAJO: 2 };

/**
 * GET /api/reports/daily?date=YYYY-MM-DD — informe diario (de la hora de corte de ayer a la
 * de hoy): fallas reportadas, paros, lo atendido, pendientes, refacciones y notas del supervisor.
 * Sin fecha, el último periodo que ya cerró.
 */
export const getDailyReport = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const now = new Date();
    const cutoff = await readCutoff();
    const requested = req.query.date;
    if (requested !== undefined && !isDateKey(requested)) {
      res.status(400).json({ error: 'Fecha inválida (usa AAAA-MM-DD).' });
      return;
    }
    const latest = latestReportDate(now, cutoff);
    // El periodo en curso también se puede consultar (día siguiente al último cerrado).
    const date = typeof requested === 'string' ? requested : latest;
    const window = dailyReportWindow(date, cutoff);
    if (window.start.getTime() > now.getTime()) {
      res.status(400).json({ error: 'Ese periodo todavía no empieza.' });
      return;
    }
    const { start, end } = window;
    const features = await getFeatureFlags();
    const inventoryOn = features.inventory !== false;

    const [failures, completed, pendingRaw, downtimes, transactions, note] = await Promise.all([
      // Fallas: correctivas y cualquier OT con máquina parada levantadas en el periodo.
      findOrders({
        created_at: { gte: start, lt: end },
        status: { not: 'ANULADO' },
        OR: [{ maintenance_type: 'CORRECTIVO' }, { machine_stopped: true }],
      }),
      // Lo atendido: OT finalizadas en el periodo (cualquier tipo).
      prisma.workOrder.findMany({
        where: { status: 'FINALIZADO', completed_at: { gte: start, lt: end } },
        select: orderSelect,
        orderBy: { completed_at: 'asc' },
        take: 300,
      }),
      // Pendientes para el siguiente turno: abiertas que nacieron o se trabajaron en el periodo,
      // y las correctivas, urgentes o con máquina parada que siguen abiertas.
      findOrders({
        status: { in: [...OPEN_STATUSES] },
        created_at: { lt: end },
        OR: [
          { created_at: { gte: start } },
          { last_activity_at: { gte: start, lt: end } },
          { maintenance_type: 'CORRECTIVO' },
          { priority: 'URGENTE' },
          { machine_stopped: true },
        ],
      }),
      prisma.assetDowntime.findMany({
        where: { started_at: { lt: end }, OR: [{ ended_at: null }, { ended_at: { gt: start } }] },
        select: {
          id: true,
          reason: true,
          started_at: true,
          ended_at: true,
          asset: { select: { id: true, name: true, internal_code: true, zone: { select: { name: true } } } },
          work_order: { select: { id: true, folio: true } },
        },
        orderBy: { started_at: 'asc' },
        take: 200,
      }),
      inventoryOn
        ? prisma.inventoryTransaction.findMany({
            where: { created_at: { gte: start, lt: end }, amount: { lt: 0 } },
            select: {
              amount: true,
              unit_cost: true,
              created_at: true,
              item: { select: { id: true, name: true, internal_code: true, uom: true, purchase_cost: true } },
              work_order: { select: { id: true, folio: true } },
              user: { select: { name: true } },
            },
            orderBy: { created_at: 'asc' },
          })
        : Promise.resolve(null),
      prisma.dailyReportNote.findUnique({ where: { date: new Date(`${date}T00:00:00.000Z`) } }),
    ]);

    const failureRows = failures.map((o) => serializeOrder(o, window, now));
    const completedRows = completed.map((o) => serializeOrder(o, window, now));
    const pendingRows = pendingRaw
      .map((o) => serializeOrder(o, window, now))
      .sort((a, b) =>
        Number(b.machine_stopped) - Number(a.machine_stopped)
        || (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9)
        || new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

    const downtimeRows = downtimes.map((d) => ({
      id: d.id,
      reason: d.reason,
      started_at: d.started_at,
      ended_at: d.ended_at,
      still_down: d.ended_at === null,
      asset: d.asset ? { id: d.asset.id, name: d.asset.name, code: d.asset.internal_code } : null,
      zone: d.asset?.zone?.name ?? null,
      work_order: d.work_order,
      minutes_in_period: overlapMinutes(d.started_at, d.ended_at, start, end, now),
      total_minutes: Math.max(0, Math.round(((d.ended_at ?? now).getTime() - d.started_at.getTime()) / 60_000)),
      started_shift: shiftOf(window, d.started_at),
    }));

    // Refacciones usadas, agrupadas por repuesto.
    const parts = new Map<string, { id: string; code: string; name: string; uom: string; quantity: number; cost: number; work_orders: Set<number> }>();
    for (const tx of transactions ?? []) {
      if (!tx.item) continue;
      const row = parts.get(tx.item.id) ?? {
        id: tx.item.id,
        code: tx.item.internal_code,
        name: tx.item.name,
        uom: tx.item.uom,
        quantity: 0,
        cost: 0,
        work_orders: new Set<number>(),
      };
      const qty = Math.abs(tx.amount);
      row.quantity += qty;
      row.cost += qty * (tx.unit_cost ?? tx.item.purchase_cost ?? 0);
      if (tx.work_order) row.work_orders.add(tx.work_order.folio);
      parts.set(tx.item.id, row);
    }
    const partRows = [...parts.values()]
      .map((p) => ({ ...p, work_orders: [...p.work_orders].sort((a, b) => a - b) }))
      .sort((a, b) => b.cost - a.cost || b.quantity - a.quantity);

    const byShift = <T extends { [k: string]: unknown }>(rows: T[], key: keyof T) => ({
      DIA: rows.filter((r) => r[key] === 'DIA').length,
      NOCHE: rows.filter((r) => r[key] === 'NOCHE').length,
    });
    const byType = (rows: { maintenance_type: string }[]) => ({
      CORRECTIVO: rows.filter((r) => r.maintenance_type === 'CORRECTIVO').length,
      PREVENTIVO: rows.filter((r) => r.maintenance_type === 'PREVENTIVO').length,
      SERVICIO: rows.filter((r) => r.maintenance_type === 'SERVICIO').length,
    });

    res.json({
      date,
      latest_date: latest,
      cutoff_hour: cutoff,
      in_progress: end.getTime() > now.getTime(),
      window: { start, mid: window.mid, end },
      shifts: { DIA: shiftLabel(cutoff, 'DIA'), NOCHE: shiftLabel(cutoff, 'NOCHE') },
      generated_at: now,
      inventory_enabled: inventoryOn,
      summary: {
        failures: failureRows.length,
        failures_by_shift: byShift(failureRows, 'created_shift'),
        failures_machine_stopped: failureRows.filter((r) => r.machine_stopped).length,
        failures_still_open: failureRows.filter((r) => r.open_days !== null).length,
        completed: completedRows.length,
        completed_by_shift: byShift(completedRows, 'completed_shift'),
        completed_by_type: byType(completedRows),
        downtime_events: downtimeRows.length,
        downtime_minutes: downtimeRows.reduce((sum, d) => sum + d.minutes_in_period, 0),
        still_down: downtimeRows.filter((d) => d.still_down).length,
        pending: pendingRows.length,
        parts_cost: partRows.reduce((sum, p) => sum + p.cost, 0),
        parts_lines: partRows.length,
      },
      failures: failureRows,
      completed: completedRows,
      pending: pendingRows,
      downtimes: downtimeRows,
      parts: inventoryOn ? partRows : null,
      note: note
        ? { notes: note.notes, updated_by_name: note.updated_by_name, updated_at: note.updated_at }
        : null,
    });
  } catch (error) {
    console.error('Error generando informe diario:', error);
    res.status(500).json({ error: 'No se pudo generar el informe diario' });
  }
};

/** PUT /api/reports/daily/notes — guarda las notas del supervisor de un día. */
export const saveDailyReportNotes = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { date, notes } = req.body ?? {};
    if (!isDateKey(date)) {
      res.status(400).json({ error: 'Fecha inválida (usa AAAA-MM-DD).' });
      return;
    }
    if (typeof notes !== 'string' || notes.length > NOTES_MAX) {
      res.status(400).json({ error: `Las notas deben ser texto de máximo ${NOTES_MAX} caracteres.` });
      return;
    }
    const key = new Date(`${date}T00:00:00.000Z`);
    const text = notes.trim();
    if (!text) {
      await prisma.dailyReportNote.deleteMany({ where: { date: key } });
      res.json({ note: null });
      return;
    }
    const userId = req.user?.userId ?? null;
    const user = userId ? await prisma.user.findUnique({ where: { id: userId }, select: { name: true } }) : null;
    const saved = await prisma.dailyReportNote.upsert({
      where: { date: key },
      create: { date: key, notes: text, updated_by_id: userId, updated_by_name: user?.name ?? null },
      update: { notes: text, updated_by_id: userId, updated_by_name: user?.name ?? null },
    });
    res.json({ note: { notes: saved.notes, updated_by_name: saved.updated_by_name, updated_at: saved.updated_at } });
  } catch (error) {
    console.error('Error guardando notas del informe diario:', error);
    res.status(500).json({ error: 'No se pudieron guardar las notas' });
  }
};

/** PUT /api/reports/daily/settings — hora de corte del informe (solo Administrador). */
export const updateDailyReportSettings = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const raw = req.body?.cutoff_hour;
    const hour = Number(raw);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
      res.status(400).json({ error: 'La hora de corte debe ser un número entero de 0 a 23.' });
      return;
    }
    const existing = await prisma.systemSettings.findFirst({ select: { id: true } });
    if (existing) {
      await prisma.systemSettings.update({ where: { id: existing.id }, data: { daily_report_cutoff_hour: hour } });
    } else {
      await prisma.systemSettings.create({ data: { daily_report_cutoff_hour: hour } });
    }
    res.json({ cutoff_hour: hour });
  } catch (error) {
    console.error('Error guardando hora de corte del informe diario:', error);
    res.status(500).json({ error: 'No se pudo guardar la hora de corte' });
  }
};
