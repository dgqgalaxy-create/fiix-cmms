/**
 * Generación de órdenes desde planes preventivos (cron diario y botón «Generar ahora»).
 *
 * Cada OT generada lleva la fecha del plan como fecha programada y fecha límite
 * (fin del día de planta), la zona del equipo, los responsables / cuadrilla del
 * plan y sus pasos para palomear. Todas las fechas se calculan en hora de planta.
 */
import prisma from '../config/prisma';
import { emitRefresh } from './socket';
import { plantDateParts, plantDayStartMs, plantWallClockToDate } from './plantTimezone';
import { triggerWorkOrderAssignedNotification } from '../services/NotificationService';

type FrequencyType = 'DIAS' | 'SEMANAS' | 'MESES' | 'ANUAL';

/** Mediodía de planta del día civil de `date` (evita que la hora mueva el día). */
export function plantNoon(date: Date): Date {
  const p = plantDateParts(date);
  return plantWallClockToDate(p.year, p.month, p.day, 12) ?? date;
}

/** Fin del día de planta (23:59:59) de `date`. */
export function plantEndOfDay(date: Date): Date {
  const p = plantDateParts(date);
  return plantWallClockToDate(p.year, p.month, p.day, 23, 59, 59) ?? date;
}

/**
 * Siguiente fecha según la frecuencia, en días civiles de planta y a mediodía.
 * Meses y años conservan el día; si no existe (31 → febrero) se usa el último del mes.
 */
export function advancePlanDueDate(date: Date, type: string, value: number): Date {
  const n = Math.max(1, Math.round(Number(value) || 1));
  const p = plantDateParts(date);
  let year = p.year;
  let month = p.month;
  let day = p.day;
  if (type === 'DIAS' || type === 'SEMANAS') {
    const target = new Date(Date.UTC(p.year, p.month - 1, p.day + (type === 'SEMANAS' ? n * 7 : n)));
    year = target.getUTCFullYear();
    month = target.getUTCMonth() + 1;
    day = target.getUTCDate();
  } else {
    const total = p.month - 1 + (type === 'ANUAL' ? n * 12 : n);
    year = p.year + Math.floor(total / 12);
    month = (total % 12) + 1;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    day = Math.min(p.day, lastDay);
  }
  return plantWallClockToDate(year, month, day, 12) ?? new Date(date.getTime() + n * 86_400_000);
}

/** Días civiles de planta entre `from` y `to` (positivo si `to` es posterior). */
export function plantDaysBetween(from: Date, to: Date): number {
  return Math.round((plantDayStartMs(to) - plantDayStartMs(from)) / 86_400_000);
}

const planInclude = {
  required_items: { include: { item: true } },
  asset: { select: { zone_id: true } },
} as const;

export type GeneratedPlanOrder = { id: string; folio: number; next_due_date: Date };

/**
 * Crea la OT de la fecha actual del plan y avanza `next_due_date` una frecuencia.
 * `actorId` = quien pulsó «Generar ahora» (null = automático).
 */
export async function generatePlanWorkOrder(planId: string, actorId: string | null): Promise<GeneratedPlanOrder | null> {
  const plan = await prisma.maintenancePlan.findUnique({ where: { id: planId }, include: planInclude });
  if (!plan) return null;

  const creatorId =
    actorId ??
    (await prisma.user.findFirst({ where: { role: 'ADMINISTRADOR', is_active: true }, orderBy: { created_at: 'asc' }, select: { id: true } }))?.id ??
    (await prisma.user.findFirst({ where: { role: 'ADMINISTRADOR' }, orderBy: { created_at: 'asc' }, select: { id: true } }))?.id;
  if (!creatorId) throw new Error('No hay un Administrador para registrar la orden automática.');

  let desc = plan.description ? `${plan.description}\n\n` : '';
  if (plan.required_items.length > 0) {
    desc += '--- REPUESTOS REQUERIDOS ---\n';
    for (const req of plan.required_items) desc += `- ${req.quantity_required} x [${req.item.internal_code}] ${req.item.name}\n`;
  }

  // Solo usuarios activos; un responsable dado de baja se omite sin romper el plan.
  const assignees = plan.assigned_user_ids.length
    ? await prisma.user.findMany({ where: { id: { in: plan.assigned_user_ids }, is_active: true }, select: { id: true } })
    : [];
  const crew = plan.crew_id ? await prisma.crew.findFirst({ where: { id: plan.crew_id, is_active: true }, select: { id: true } }) : null;
  const tasks = plan.tasks.map((text) => text.trim()).filter(Boolean);
  const dueDay = plan.next_due_date;
  const nextDue = advancePlanDueDate(dueDay, plan.frequency_type as FrequencyType, plan.frequency_value);

  const order = await prisma.$transaction(async (tx) => {
    const created = await tx.workOrder.create({
      data: {
        title: `[PREVENTIVO] ${plan.title}`,
        description: desc,
        asset_id: plan.asset_id,
        zone_id: plan.asset?.zone_id ?? null,
        priority: 'NORMAL',
        maintenance_type: 'PREVENTIVO',
        status: 'PENDIENTE',
        created_by_id: creatorId,
        maintenance_plan_id: plan.id,
        estimated_hours: plan.estimated_hours ?? null,
        scheduled_date: plantNoon(dueDay),
        due_date: plantEndOfDay(dueDay),
        crew_id: crew?.id ?? null,
        ...(assignees.length
          ? { assigned_technicians: { connect: assignees.map((u) => ({ id: u.id })) }, assigned_at: new Date() }
          : {}),
        ...(tasks.length ? { tasks: { create: tasks.map((text, index) => ({ text, order: index })) } } : {}),
      },
      select: { id: true, folio: true, title: true, priority: true },
    });
    await tx.maintenancePlan.update({
      where: { id: plan.id },
      data: { last_triggered_at: new Date(), next_due_date: nextDue },
    });
    return created;
  });

  if (assignees.length) {
    await triggerWorkOrderAssignedNotification(order, assignees.map((u) => u.id), actorId).catch((error) =>
      console.error('Aviso de asignación del preventivo:', error)
    );
  }
  emitRefresh('refresh_work_orders');
  emitRefresh('refresh_maintenance');
  return { id: order.id, folio: order.folio, next_due_date: nextDue };
}

/** OT abierta generada por el plan (para no duplicar), o null. */
export async function findOpenPlanOrder(planId: string) {
  return prisma.workOrder.findFirst({
    where: { maintenance_plan_id: planId, status: { in: ['PENDIENTE', 'EN_PROCESO', 'EN_ESPERA'] } },
    orderBy: { created_at: 'desc' },
    select: { id: true, folio: true, scheduled_date: true },
  });
}

/**
 * Cron diario: genera la OT de cada plan activo cuya fecha menos los días de
 * anticipación ya llegó (en días de planta). Si el servidor estuvo apagado varios
 * días, genera una sola vez por plan y la fecha sigue avanzando en las corridas siguientes.
 */
export async function runPlanGeneration(): Promise<number> {
  const now = new Date();
  const plans = await prisma.maintenancePlan.findMany({
    where: { is_active: true },
    select: { id: true, title: true, next_due_date: true, days_in_advance: true, schedule_mode: true },
  });
  let generated = 0;
  for (const plan of plans) {
    const daysLeft = plantDaysBetween(now, plan.next_due_date);
    if (daysLeft > plan.days_in_advance) continue;
    // «Desde el cierre»: mientras la orden anterior siga abierta no se genera otra; al
    // cerrarla, la fecha se recalcula (reschedulePlanFromClose).
    if (plan.schedule_mode === 'DESDE_CIERRE' && (await findOpenPlanOrder(plan.id))) continue;
    // Ya existe la OT de esta misma fecha (p. ej. «Generar ahora» y luego el cron).
    const dueStart = plantDayStartMs(plan.next_due_date);
    const sameDay = await prisma.workOrder.findFirst({
      where: {
        maintenance_plan_id: plan.id,
        scheduled_date: { gte: new Date(dueStart - 86_400_000), lte: new Date(dueStart + 2 * 86_400_000) },
      },
      select: { id: true, scheduled_date: true },
    });
    if (sameDay?.scheduled_date && plantDayStartMs(sameDay.scheduled_date) === dueStart) continue;
    try {
      const result = await generatePlanWorkOrder(plan.id, null);
      if (result) {
        generated += 1;
        console.log(`Preventivo generado: ${plan.title} → FOL-${result.folio}`);
      }
    } catch (error) {
      console.error(`No se pudo generar el preventivo «${plan.title}»:`, error);
    }
  }
  return generated;
}

/**
 * Plan «desde el cierre»: al finalizar una de sus órdenes, la siguiente fecha se cuenta
 * desde el día del cierre (si ya no queda otra orden abierta del plan).
 */
export async function reschedulePlanFromClose(planId: string, completedAt: Date): Promise<Date | null> {
  const plan = await prisma.maintenancePlan.findUnique({
    where: { id: planId },
    select: { id: true, schedule_mode: true, frequency_type: true, frequency_value: true },
  });
  if (!plan || plan.schedule_mode !== 'DESDE_CIERRE') return null;
  if (await findOpenPlanOrder(plan.id)) return null;
  const next = advancePlanDueDate(completedAt, plan.frequency_type as FrequencyType, plan.frequency_value);
  await prisma.maintenancePlan.update({ where: { id: plan.id }, data: { next_due_date: next } });
  emitRefresh('refresh_maintenance');
  return next;
}
