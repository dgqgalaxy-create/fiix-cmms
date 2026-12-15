import { Response } from 'express';
import prisma from '../config/prisma';
import { AuthRequest } from '../middlewares/authMiddleware';
import { getFeatureFlags } from '../utils/features';
import { plantAddDays, plantDateParts, plantWallClockToDate } from '../utils/plantTimezone';
import { getMexicoCityNow } from '../utils/checklistReminder';
import { addDaysKey, buildPlanningDays, partsForecast, projectPlanOccurrences } from '../utils/planningForecast';

const OPEN_STATUSES = ['PENDIENTE', 'EN_PROCESO', 'EN_ESPERA'] as const;

/**
 * GET /api/home/overview — datos de «Hoy» y alertas de otros módulos para la pantalla de Inicio.
 * Todo en hora de planta. Lo que depende de un módulo apagado (inventario, checklist) llega en null.
 */
export const getHomeOverview = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const now = new Date();
    const p = plantDateParts(now);
    const dayStart = plantWallClockToDate(p.year, p.month, p.day) ?? now;
    const nextDayStart = plantAddDays(dayStart.getTime(), 1);
    const today = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
    const features = await getFeatureFlags();
    const enabled = (key: string) => features[key] !== false;

    const [createdToday, closedToday, oldestOpen, pmDue, lowStock, checklist, approvalsPending, latePurchases] = await Promise.all([
      prisma.workOrder.count({ where: { created_at: { gte: dayStart, lt: nextDayStart }, status: { not: 'ANULADO' } } }),
      prisma.workOrder.count({ where: { status: 'FINALIZADO', completed_at: { gte: dayStart, lt: nextDayStart } } }),
      prisma.workOrder.findFirst({
        where: { status: { in: [...OPEN_STATUSES] } },
        orderBy: { created_at: 'asc' },
        select: { id: true, folio: true, title: true, created_at: true },
      }),
      prisma.maintenancePlan.findMany({
        where: { is_active: true, next_due_date: { lt: nextDayStart } },
        select: { next_due_date: true },
      }),
      enabled('inventory')
        ? prisma.item.count({
            // Mismo criterio que el filtro «Stock bajo» de Inventario (al tocar la alerta se ve la misma lista).
            where: { is_active: true, stock: { lte: prisma.item.fields.minimum_inventory } },
          })
        : Promise.resolve(null),
      enabled('checklists')
        ? prisma.dailyChecklist.findFirst({
            where: { date: getMexicoCityNow().asDate },
            select: { id: true, status: true },
          })
        : Promise.resolve(undefined),
      prisma.workOrder.count({ where: { approval_status: 'PENDIENTE', status: { in: [...OPEN_STATUSES] } } }),
      // Compras atrasadas: aprobadas o enviadas con fecha esperada anterior a hoy.
      enabled('purchases')
        ? prisma.purchaseOrder.count({ where: { status: { in: ['APROBADA', 'ENVIADA'] }, expected_date: { not: null, lt: dayStart } } })
        : Promise.resolve(null),
    ]);

    const pmOverdue = pmDue.filter((plan) => plan.next_due_date < dayStart).length;
    // Planeación de los próximos 7 días: repuestos que no alcanzan y días sin técnico.
    // Si el cálculo falla, Inicio sigue sin esos chips.
    const [pmPartsShort, coverageGaps] = await Promise.all([
      enabled('inventory')
        ? partsForecast(7, now).then((items) => items.filter((item) => item.missing > 0).length).catch(() => null)
        : Promise.resolve(null),
      (async () => {
        const toKey = addDaysKey(today, 6);
        const projected = await projectPlanOccurrences(today, toKey, now);
        const days = await buildPlanningDays(today, toKey, projected, now);
        return days.filter((day) => day.coverage === 'none' || day.coverage === 'no_night' || day.coverage === 'no_day').length;
      })().catch(() => null),
    ]);
    res.json({
      today,
      created_today: createdToday,
      closed_today: closedToday,
      oldest_open: oldestOpen
        ? {
            id: oldestOpen.id,
            folio: oldestOpen.folio,
            title: oldestOpen.title,
            created_at: oldestOpen.created_at,
            days: Math.max(0, Math.floor((dayStart.getTime() - startOfPlantDay(oldestOpen.created_at)) / 86_400_000)),
          }
        : null,
      pm_overdue: pmOverdue,
      pm_due_today: pmDue.length - pmOverdue,
      low_stock: lowStock,
      // undefined → módulo apagado (null en JSON); null → aún no se crea el de hoy.
      checklist_today:
        checklist === undefined
          ? null
          : { exists: Boolean(checklist), status: checklist?.status ?? null, id: checklist?.id ?? null },
      approvals_pending: approvalsPending,
      late_purchases: latePurchases,
      pm_parts_short: pmPartsShort,
      coverage_gaps: coverageGaps,
    });
  } catch (error) {
    console.error('Error en el resumen de Inicio:', error);
    res.status(500).json({ error: 'No se pudo cargar el resumen de Inicio.' });
  }
};

function startOfPlantDay(date: Date): number {
  const p = plantDateParts(date);
  return (plantWallClockToDate(p.year, p.month, p.day) ?? date).getTime();
}
