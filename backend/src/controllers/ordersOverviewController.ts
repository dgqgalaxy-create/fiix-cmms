import { Request, Response } from 'express';
import prisma from '../config/prisma';
import { plantDateParts, plantWallClockToDate } from '../utils/plantTimezone';
import { addDaysToKey, isDateKey, overlapMinutes } from '../utils/dailyReportWindow';

const OPEN_STATUSES = ['PENDIENTE', 'EN_PROCESO', 'EN_ESPERA'] as const;
const TYPES = ['CORRECTIVO', 'PREVENTIVO', 'SERVICIO'] as const;
const PRIORITIES = ['URGENTE', 'NORMAL', 'BAJO'] as const;
const MAX_DAYS = 731;

const pad = (n: number) => String(n).padStart(2, '0');
const dayKey = (date: Date) => {
  const p = plantDateParts(date);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
};
const startOf = (key: string): Date => {
  const [y, m, d] = key.split('-').map(Number);
  return plantWallClockToDate(y, m, d) ?? new Date(`${key}T06:00:00.000Z`);
};

/** Lunes de la semana (fecha civil) de un día YYYY-MM-DD. */
function mondayOf(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return addDaysToKey(key, -((weekday + 6) % 7));
}

export type Granularity = 'day' | 'week' | 'month';

/** Agrupa por día hasta 62 días, por semana hasta 26 semanas y por mes después. */
export function granularityFor(days: number): Granularity {
  if (days <= 62) return 'day';
  if (days <= 182) return 'week';
  return 'month';
}

export function bucketKey(key: string, granularity: Granularity): string {
  if (granularity === 'day') return key;
  if (granularity === 'week') return mondayOf(key);
  return `${key.slice(0, 7)}-01`;
}

/** Promedio y mediana redondeados (minutos); null sin datos. */
export function stats(values: number[]): { count: number; avg: number | null; median: number | null } {
  const clean = values.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (!clean.length) return { count: 0, avg: null, median: null };
  const mid = Math.floor(clean.length / 2);
  const median = clean.length % 2 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
  return {
    count: clean.length,
    avg: Math.round(clean.reduce((sum, v) => sum + v, 0) / clean.length),
    median: Math.round(median),
  };
}

const orderSelect = {
  id: true,
  folio: true,
  title: true,
  status: true,
  priority: true,
  maintenance_type: true,
  machine_stopped: true,
  created_at: true,
  started_at: true,
  completed_at: true,
  accumulated_time_ms: true,
  asset: { select: { id: true, name: true, internal_code: true } },
  failure_problem: { select: { id: true, name: true } },
  failure_cause: { select: { id: true, name: true } },
} as const;

/**
 * GET /api/stats/orders-overview?from=YYYY-MM-DD&to=YYYY-MM-DD — estadística de órdenes del
 * periodo (días de planta, ambos incluidos): creadas vs finalizadas, equipos con más fallas y
 * paro, fallas más frecuentes y tiempos de respuesta y reparación.
 */
export const getOrdersOverview = async (req: Request, res: Response): Promise<void> => {
  try {
    const now = new Date();
    const today = dayKey(now);
    const toKey = isDateKey(req.query.to) ? req.query.to : today;
    const fromKey = isDateKey(req.query.from) ? req.query.from : addDaysToKey(toKey, -89);
    if (fromKey > toKey) {
      res.status(400).json({ error: 'La fecha inicial debe ser anterior a la final.' });
      return;
    }
    const days = Math.round((Date.UTC(+toKey.slice(0, 4), +toKey.slice(5, 7) - 1, +toKey.slice(8, 10))
      - Date.UTC(+fromKey.slice(0, 4), +fromKey.slice(5, 7) - 1, +fromKey.slice(8, 10))) / 86_400_000) + 1;
    if (days > MAX_DAYS) {
      res.status(400).json({ error: 'El periodo máximo es de 2 años.' });
      return;
    }
    const start = startOf(fromKey);
    const end = startOf(addDaysToKey(toKey, 1));

    const [created, completed, openNow, downtimes] = await Promise.all([
      prisma.workOrder.findMany({
        where: { created_at: { gte: start, lt: end }, status: { not: 'ANULADO' } },
        select: orderSelect,
        orderBy: { created_at: 'asc' },
      }),
      prisma.workOrder.findMany({
        where: { status: 'FINALIZADO', completed_at: { gte: start, lt: end } },
        select: orderSelect,
        orderBy: { completed_at: 'asc' },
      }),
      prisma.workOrder.count({ where: { status: { in: [...OPEN_STATUSES] } } }),
      prisma.assetDowntime.findMany({
        where: { started_at: { lt: end }, OR: [{ ended_at: null }, { ended_at: { gt: start } }] },
        select: { started_at: true, ended_at: true, asset: { select: { id: true, name: true, internal_code: true } } },
      }),
    ]);

    // Serie creadas vs finalizadas.
    const granularity = granularityFor(days);
    const series = new Map<string, { key: string; created: number; completed: number; created_ids: string[]; completed_ids: string[] }>();
    for (let k = fromKey; k <= toKey; k = addDaysToKey(k, 1)) {
      const b = bucketKey(k, granularity);
      if (!series.has(b)) series.set(b, { key: b, created: 0, completed: 0, created_ids: [], completed_ids: [] });
    }
    for (const o of created) {
      const row = series.get(bucketKey(dayKey(o.created_at), granularity));
      if (row) { row.created += 1; row.created_ids.push(o.id); }
    }
    for (const o of completed) {
      if (!o.completed_at) continue;
      const row = series.get(bucketKey(dayKey(o.completed_at), granularity));
      if (row) { row.completed += 1; row.completed_ids.push(o.id); }
    }

    const countBy = <T extends string>(rows: { maintenance_type: string }[], keys: readonly T[]) =>
      Object.fromEntries(keys.map((k) => [k, rows.filter((r) => r.maintenance_type === k).length])) as Record<T, number>;

    // Fallas: correctivas o con máquina parada levantadas en el periodo.
    const failures = created.filter((o) => o.maintenance_type === 'CORRECTIVO' || o.machine_stopped);

    // Equipos con más fallas y tiempo de paro.
    const assets = new Map<string, { id: string; name: string; code: string; failures: number; downtime_minutes: number; order_ids: string[] }>();
    const assetRow = (a: { id: string; name: string; internal_code: string }) => {
      const row = assets.get(a.id) ?? { id: a.id, name: a.name, code: a.internal_code, failures: 0, downtime_minutes: 0, order_ids: [] };
      assets.set(a.id, row);
      return row;
    };
    for (const o of failures) {
      if (!o.asset) continue;
      const row = assetRow(o.asset);
      row.failures += 1;
      row.order_ids.push(o.id);
    }
    for (const d of downtimes) {
      if (!d.asset) continue;
      assetRow(d.asset).downtime_minutes += overlapMinutes(d.started_at, d.ended_at, start, end, now);
    }
    const topAssets = [...assets.values()]
      .filter((a) => a.failures > 0 || a.downtime_minutes > 0)
      .sort((a, b) => b.failures - a.failures || b.downtime_minutes - a.downtime_minutes)
      .slice(0, 10);

    // Fallas más frecuentes (problema y causa).
    const group = (pick: (o: (typeof failures)[number]) => { id: string; name: string } | null) => {
      const map = new Map<string, { id: string; name: string; count: number; order_ids: string[] }>();
      let uncoded: string[] = [];
      for (const o of failures) {
        const g = pick(o);
        if (!g) { uncoded = [...uncoded, o.id]; continue; }
        const row = map.get(g.id) ?? { id: g.id, name: g.name, count: 0, order_ids: [] };
        row.count += 1;
        row.order_ids.push(o.id);
        map.set(g.id, row);
      }
      return {
        rows: [...map.values()].sort((a, b) => b.count - a.count).slice(0, 10),
        uncoded: { count: uncoded.length, order_ids: uncoded },
      };
    };

    // Tiempos (OT finalizadas en el periodo).
    const timeRows = (rows: typeof completed) => ({
      count: rows.length,
      response: stats(rows.filter((o) => o.started_at).map((o) => (o.started_at!.getTime() - o.created_at.getTime()) / 60_000)),
      repair: stats(rows.map((o) => Number(o.accumulated_time_ms ?? 0) / 60_000).filter((v) => v > 0)),
      total: stats(rows.map((o) => ((o.completed_at ?? o.created_at).getTime() - o.created_at.getTime()) / 60_000)),
    });

    const lite = (o: (typeof created)[number]) => ({
      id: o.id,
      folio: o.folio,
      title: o.title,
      status: o.status,
      priority: o.priority,
      maintenance_type: o.maintenance_type,
      machine_stopped: o.machine_stopped,
      asset: o.asset?.name ?? null,
      created_at: o.created_at,
      completed_at: o.completed_at,
    });
    const orders = new Map<string, ReturnType<typeof lite>>();
    for (const o of [...created, ...completed]) orders.set(o.id, lite(o));

    const createdStillOpen = created.filter((o) => OPEN_STATUSES.includes(o.status as (typeof OPEN_STATUSES)[number]));

    res.json({
      from: fromKey,
      to: toKey,
      days,
      granularity,
      totals: {
        created: created.length,
        completed: completed.length,
        balance: completed.length - created.length,
        open_now: openNow,
        created_still_open: createdStillOpen.length,
        failures: failures.length,
        created_by_type: countBy(created, TYPES),
        completed_by_type: countBy(completed, TYPES),
      },
      series: [...series.values()],
      top_assets: topAssets,
      problems: group((o) => o.failure_problem),
      causes: group((o) => o.failure_cause),
      times: {
        all: timeRows(completed),
        by_priority: PRIORITIES.map((p) => ({ key: p, ...timeRows(completed.filter((o) => o.priority === p)) })),
        by_type: TYPES.map((t) => ({ key: t, ...timeRows(completed.filter((o) => o.maintenance_type === t)) })),
      },
      created_ids: created.map((o) => o.id),
      completed_ids: completed.map((o) => o.id),
      created_open_ids: createdStillOpen.map((o) => o.id),
      orders: [...orders.values()],
    });
  } catch (error) {
    console.error('Error calculando estadística de órdenes:', error);
    res.status(500).json({ error: 'No se pudo calcular la estadística de órdenes' });
  }
};
