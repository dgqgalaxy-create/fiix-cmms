import type { Request, Response } from 'express';
import prisma from '../config/prisma';
import { dominantPatternType, loadRosterSnapshot, rosterDayFor } from '../utils/rosterSchedule';
import { commitmentLevel, realHours, remainingHours, roundHours } from '../utils/laborEstimate';

const DAY_MS = 24 * 60 * 60 * 1000;
const OPEN_STATUSES = ['PENDIENTE', 'EN_PROCESO', 'EN_ESPERA'] as const;

const toDayKey = (date: Date): string => date.toISOString().slice(0, 10);
const startOfToday = (): Date => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
};

/**
 * GET /api/workload?days=14&zoneIds=...
 *
 * Carga por técnico y por día: órdenes abiertas, vencidas, programadas y
 * capacidad del horario (roster). Sirve para decidir a quién asignar sin
 * sobrecargar a nadie.
 */
export const getWorkload = async (req: Request, res: Response): Promise<void> => {
  try {
    const daysParam = Number(req.query.days ?? 14);
    const days = Math.min(42, Math.max(7, Number.isFinite(daysParam) ? Math.round(daysParam) : 14));

    const from = startOfToday();
    const to = new Date(from.getTime() + (days - 1) * DAY_MS);
    const toEnd = new Date(to.getTime() + DAY_MS - 1);

    const zoneIdsRaw = String(req.query.zoneIds ?? '').trim();
    const zoneIds = zoneIdsRaw
      ? [...new Set(zoneIdsRaw.split(',').map((id) => id.trim()).filter(Boolean))]
      : [];

    const settings = await prisma.systemSettings.findFirst({
      select: { performance_config: true },
    });
    const config = (settings?.performance_config ?? {}) as {
      hours_by_code?: Record<string, number>;
      shift_end_by_code?: Record<string, string>;
    };
    const hoursByCode = config.hours_by_code ?? {
      D: 12,
      N: 12,
      M: 9,
      M_SAT: 5,
      D_TE: 12,
      N_TE: 12,
      TE: 8,
      TXT: 8,
      CURSO: 8,
      PSG: 0,
      V: 0,
      I: 0,
      F: 0,
      X: 0,
    };
    const shiftEndByCode = config.shift_end_by_code ?? {};

    const technicians = await prisma.user.findMany({
      where: { is_active: true, role: { in: ['TECNICO', 'GESTIONADOR'] } },
      select: { id: true, name: true, role: true },
      orderBy: { name: 'asc' },
    });

    const workOrders = await prisma.workOrder.findMany({
      where: {
        status: { in: [...OPEN_STATUSES] },
        ...(zoneIds.length > 0 ? { zone_id: { in: zoneIds } } : {}),
      },
      select: {
        id: true,
        title: true,
        folio: true,
        status: true,
        priority: true,
        scheduled_date: true,
        due_date: true,
        created_at: true,
        estimated_hours: true,
        accumulated_time_ms: true,
        started_at: true,
        last_resumed_at: true,
        asset: { select: { name: true } },
        zone: { select: { name: true } },
        assigned_technicians: { select: { id: true } },
      },
    });

    const roster = await loadRosterSnapshot(prisma as never, from, toEnd);

    const today = from.getTime();
    const now = new Date();
    // Horas por OT: reales (cronómetro) y pendientes según la estimación.
    const hoursByOrder = new Map(
      workOrders.map((wo) => {
        const real = realHours(wo, now);
        return [wo.id, { real, remaining: remainingHours(wo.estimated_hours, real) }];
      })
    );

    const rows = technicians.map((tech) => {
      const mine = workOrders.filter((wo) => wo.assigned_technicians.some((t) => t.id === tech.id));

      const perDay = new Map<string, number>();
      for (let i = 0; i < days; i += 1) {
        perDay.set(toDayKey(new Date(from.getTime() + i * DAY_MS)), 0);
      }

      let overdue = 0;
      let dueThisPeriod = 0;
      for (const wo of mine) {
        if (wo.due_date) {
          const dueDay = toDayKey(wo.due_date);
          if (wo.due_date.getTime() < today) overdue += 1;
          if (perDay.has(dueDay)) {
            perDay.set(dueDay, (perDay.get(dueDay) ?? 0) + 1);
            dueThisPeriod += 1;
          }
        }
        if (wo.scheduled_date) {
          const scheduledDay = toDayKey(wo.scheduled_date);
          if (perDay.has(scheduledDay)) {
            perDay.set(scheduledDay, (perDay.get(scheduledDay) ?? 0) + 1);
          }
        }
      }

      let scheduledHours = 0;
      for (let i = 0; i < days; i += 1) {
        const day = toDayKey(new Date(from.getTime() + i * DAY_MS));
        const rosterDay = rosterDayFor(roster, tech.id, day, { hoursByCode, shiftEndByCode });
        scheduledHours += rosterDay.hours;
      }

      const patternType = dominantPatternType(roster, tech.id, from, toEnd);

      // Carga comprometida: lo que falta de sus OT abiertas con estimación.
      let committed = 0;
      let unestimated = 0;
      for (const wo of mine) {
        const remaining = hoursByOrder.get(wo.id)?.remaining ?? null;
        if (remaining == null) unestimated += 1;
        else committed += remaining;
      }
      const commitment = commitmentLevel(committed, scheduledHours);

      return {
        user_id: tech.id,
        name: tech.name,
        role: tech.role,
        shift_code: patternType,
        open_wos: mine.length,
        in_progress: mine.filter((wo) => wo.status === 'EN_PROCESO').length,
        overdue,
        due_this_period: dueThisPeriod,
        urgent: mine.filter((wo) => wo.priority === 'URGENTE').length,
        scheduled_hours: Math.round(scheduledHours * 10) / 10,
        committed_hours: Math.round(committed * 10) / 10,
        unestimated_wos: unestimated,
        commitment_pct: commitment.pct,
        commitment_level: commitment.level,
        per_day: [...perDay.entries()].map(([date, count]) => ({ date, count })),
        // Lista completa de órdenes abiertas del técnico (para abrir el detalle desde el tablero).
        orders: [...mine]
          .sort((a, b) => {
            const priorityRank: Record<string, number> = { URGENTE: 0, NORMAL: 1, BAJO: 2 };
            const rankDiff = (priorityRank[a.priority] ?? 3) - (priorityRank[b.priority] ?? 3);
            if (rankDiff !== 0) return rankDiff;
            const dueA = a.due_date ? a.due_date.getTime() : Number.MAX_SAFE_INTEGER;
            const dueB = b.due_date ? b.due_date.getTime() : Number.MAX_SAFE_INTEGER;
            return dueA - dueB;
          })
          .map((wo) => ({
            id: wo.id,
            folio: wo.folio,
            title: wo.title,
            status: wo.status,
            priority: wo.priority,
            asset_name: wo.asset?.name ?? null,
            zone_name: wo.zone?.name ?? null,
            scheduled_date: wo.scheduled_date ? wo.scheduled_date.toISOString() : null,
            due_date: wo.due_date ? wo.due_date.toISOString() : null,
            created_at: wo.created_at.toISOString(),
            overdue: Boolean(wo.due_date && wo.due_date.getTime() < today),
            estimated_hours: wo.estimated_hours,
            real_hours: roundHours(hoursByOrder.get(wo.id)?.real ?? 0),
            remaining_hours: (() => {
              const remaining = hoursByOrder.get(wo.id)?.remaining;
              return remaining == null ? null : roundHours(remaining);
            })(),
          })),
      };
    });

    const activeRows = rows.filter((row) => row.scheduled_hours > 0 || row.open_wos > 0);
    const avgOpen = activeRows.length
      ? activeRows.reduce((sum, row) => sum + row.open_wos, 0) / activeRows.length
      : 0;

    const enriched = rows.map((row) => {
      const relative = avgOpen > 0 ? Math.round((row.open_wos / avgOpen) * 100) : 0;
      return {
        ...row,
        load_pct: relative,
        load_level: relative >= 150 ? 'alta' : relative >= 75 ? 'media' : 'baja',
      };
    });

    // Con estimaciones se sugiere por horas libres; sin ellas, por número de OT abiertas.
    const teamHasEstimates = enriched.some((row) => row.committed_hours > 0);
    const suggestion = teamHasEstimates
      ? [...enriched]
          .filter((row) => row.scheduled_hours > 0)
          .sort(
            (a, b) =>
              (a.commitment_pct ?? Number.MAX_SAFE_INTEGER) - (b.commitment_pct ?? Number.MAX_SAFE_INTEGER) ||
              a.open_wos - b.open_wos
          )[0] ?? null
      : [...enriched]
          .filter((row) => row.scheduled_hours > 0 || row.open_wos > 0)
          .sort((a, b) => a.open_wos - b.open_wos || a.overdue - b.overdue)[0] ?? null;

    res.json({
      from: from.toISOString(),
      to: toEnd.toISOString(),
      days,
      zone_ids: zoneIds,
      rows: enriched,
      totals: {
        open_wos: workOrders.length,
        unassigned: workOrders.filter((wo) => wo.assigned_technicians.length === 0).length,
        overdue: enriched.reduce((sum, row) => sum + row.overdue, 0),
        technicians: technicians.length,
        avg_open: Math.round(avgOpen * 10) / 10,
        committed_hours: Math.round(enriched.reduce((sum, row) => sum + row.committed_hours, 0) * 10) / 10,
        scheduled_hours: Math.round(enriched.reduce((sum, row) => sum + row.scheduled_hours, 0) * 10) / 10,
        unassigned_estimated_hours:
          Math.round(
            workOrders
              .filter((wo) => wo.assigned_technicians.length === 0)
              .reduce((sum, wo) => sum + (hoursByOrder.get(wo.id)?.remaining ?? 0), 0) * 10
          ) / 10,
        unestimated_wos: workOrders.filter((wo) => wo.estimated_hours == null).length,
      },
      suggestion: suggestion
        ? {
            user_id: suggestion.user_id,
            name: suggestion.name,
            open_wos: suggestion.open_wos,
            reason: teamHasEstimates
              ? `Más horas libres: ${suggestion.committed_hours} h comprometidas de ${suggestion.scheduled_hours} h de turno (${suggestion.commitment_pct ?? 0} %)`
              : `Menor carga del equipo (${suggestion.open_wos} OT abiertas vs. promedio ${Math.round(avgOpen * 10) / 10})`,
          }
        : null,
    });
  } catch (error) {
    console.error('[workload] getWorkload', error);
    res.status(500).json({ error: 'No se pudo calcular la carga de trabajo' });
  }
};
