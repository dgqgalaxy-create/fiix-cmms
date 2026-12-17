/**
 * Planeación: preventivos futuros, carga por día contra horas de turno, cobertura de
 * turnos y repuestos para los preventivos próximos.
 *
 * Todo se calcula por día civil de planta (clave AAAA-MM-DD). Los «preventivos futuros»
 * son estimaciones: fechas en las que un plan activo generará su orden si nada cambia.
 */
import prisma from '../config/prisma';
import { plantDateParts, plantWallClockToDate } from './plantTimezone';
import { advancePlanDueDate } from './pmGenerator';
import { loadRosterSnapshot, rosterDayFor } from './rosterSchedule';
import { realHours, remainingHours } from './laborEstimate';
import { getOnOrderByItem } from './purchaseInsights';
import { notifyUsers } from './notifyUsers';

const DAY_MS = 86_400_000;
const OPEN_STATUSES = ['PENDIENTE', 'EN_PROCESO', 'EN_ESPERA'] as const;
/** Máximo de días que se calculan en una consulta (el calendario pide ~3 meses). */
export const MAX_FORECAST_DAYS = 100;

export const DEFAULT_HOURS_BY_CODE: Record<string, number> = {
  D: 12, N: 12, M: 9, M_SAT: 5, D_TE: 12, N_TE: 12, TE: 8, TXT: 8, CURSO: 8,
  PSG: 0, V: 0, I: 0, F: 0, X: 0,
};
const NIGHT_CODES = new Set(['N', 'N_TE']);
/** En curso cuenta como horas del turno, pero no cubre la planta. */
const NOT_COVERING_CODES = new Set(['CURSO']);

/** Clave AAAA-MM-DD del día de planta. */
export function plantDayKey(date: Date): string {
  const p = plantDateParts(date);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

export function addDaysKey(key: string, days: number): string {
  return new Date(Date.parse(`${key}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Mediodía de planta del día `key`. */
export function keyToPlantNoon(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return plantWallClockToDate(y, m, d, 12) ?? new Date(`${key}T18:00:00Z`);
}

export function isDayKey(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`));
}

export async function loadRosterHoursConfig() {
  const settings = await prisma.systemSettings.findFirst({ select: { performance_config: true } });
  const config = (settings?.performance_config ?? {}) as {
    hours_by_code?: Record<string, number>;
    shift_end_by_code?: Record<string, string>;
  };
  return {
    hoursByCode: config.hours_by_code ?? DEFAULT_HOURS_BY_CODE,
    shiftEndByCode: config.shift_end_by_code ?? {},
  };
}

export interface ProjectedPreventive {
  plan_id: string;
  plan_title: string;
  asset_id: string;
  asset_name: string | null;
  asset_code: string | null;
  date: string;
  /** Día en que se generará la orden (fecha − días de anticipación). */
  generates_on: string;
  estimated_hours: number | null;
  schedule_mode: string;
  /** DESDE_CIERRE con orden abierta: la fecha supone que se cierra hoy. */
  after_open_order: boolean;
  items: Array<{ item_id: string; name: string; code: string | null; uom: string | null; quantity: number }>;
}

/**
 * Fechas en que cada plan activo generará su orden entre `fromKey` y `toKey`.
 * FIJO: desde la próxima fecha, frecuencia tras frecuencia.
 * DESDE_CIERRE: si hay una orden abierta, la siguiente se estima contando desde hoy
 * (como si se cerrara hoy); si no, desde la próxima fecha del plan.
 */
export async function projectPlanOccurrences(fromKey: string, toKey: string, now: Date = new Date()): Promise<ProjectedPreventive[]> {
  const plans = await prisma.maintenancePlan.findMany({
    where: { is_active: true },
    select: {
      id: true, title: true, asset_id: true, frequency_type: true, frequency_value: true,
      next_due_date: true, days_in_advance: true, estimated_hours: true, schedule_mode: true,
      asset: { select: { name: true, internal_code: true } },
      required_items: { select: { quantity_required: true, item: { select: { id: true, name: true, internal_code: true, uom: true } } } },
    },
  });
  const sinceClose = plans.filter((plan) => plan.schedule_mode === 'DESDE_CIERRE').map((plan) => plan.id);
  const openOrders = sinceClose.length
    ? await prisma.workOrder.findMany({
        where: { maintenance_plan_id: { in: sinceClose }, status: { in: [...OPEN_STATUSES] } },
        select: { maintenance_plan_id: true },
      })
    : [];
  const withOpen = new Set(openOrders.map((wo) => wo.maintenance_plan_id));
  const todayKey = plantDayKey(now);

  const result: ProjectedPreventive[] = [];
  for (const plan of plans) {
    const afterOpen = plan.schedule_mode === 'DESDE_CIERRE' && withOpen.has(plan.id);
    let date = afterOpen
      ? advancePlanDueDate(keyToPlantNoon(todayKey), plan.frequency_type, plan.frequency_value)
      : plan.next_due_date;
    for (let guard = 0; guard < 500; guard += 1) {
      const key = plantDayKey(date);
      if (key > toKey) break;
      if (key >= fromKey) {
        result.push({
          plan_id: plan.id,
          plan_title: plan.title,
          asset_id: plan.asset_id,
          asset_name: plan.asset?.name ?? null,
          asset_code: plan.asset?.internal_code ?? null,
          date: key,
          generates_on: addDaysKey(key, -Math.max(0, plan.days_in_advance)),
          estimated_hours: plan.estimated_hours ?? null,
          schedule_mode: plan.schedule_mode,
          after_open_order: afterOpen,
          items: plan.required_items.map((req) => ({
            item_id: req.item.id,
            name: req.item.name,
            code: req.item.internal_code ?? null,
            uom: req.item.uom ?? null,
            quantity: req.quantity_required,
          })),
        });
      }
      const next = advancePlanDueDate(date, plan.frequency_type, plan.frequency_value);
      if (next.getTime() <= date.getTime()) break;
      date = next;
    }
  }
  result.sort((a, b) => a.date.localeCompare(b.date) || a.plan_title.localeCompare(b.plan_title));
  return result;
}

export type CoverageState = 'ok' | 'none' | 'no_day' | 'no_night' | 'rest' | 'unknown';

export interface PlanningDay {
  date: string;
  capacity_hours: number;
  technicians: Array<{ id: string; name: string; code: string }>;
  day_count: number;
  night_count: number;
  order_hours: number;
  orders_count: number;
  unestimated_orders: number;
  projected_hours: number;
  projected_count: number;
  unestimated_projected: number;
  load_hours: number;
  /** Carga ÷ capacidad × 100 (null sin horario). */
  load_pct: number | null;
  coverage: CoverageState;
  holiday: string | null;
}

/**
 * Carga y cobertura por día. La capacidad son las horas de turno de técnicos y
 * gestionadores activos según Horarios. La carga son las horas que faltan de las órdenes
 * abiertas programadas ese día más las horas estimadas de los preventivos futuros.
 *
 * Cobertura: «none» si nadie trabaja un día en que la planta normalmente sí trabaja
 * (ese día de la semana tuvo personal en las 4 semanas alrededor) y no es festivo;
 * «no_night» si se usan turnos de noche y esa noche no hay nadie; «no_day» al revés.
 */
export async function buildPlanningDays(
  fromKey: string,
  toKey: string,
  projected: ProjectedPreventive[],
  now: Date = new Date()
): Promise<PlanningDay[]> {
  const { hoursByCode, shiftEndByCode } = await loadRosterHoursConfig();
  const todayKey = plantDayKey(now);
  // Referencia para saber qué días de la semana trabaja la planta: 2 semanas antes y después de hoy.
  const refFrom = addDaysKey(todayKey, -14);
  const refTo = addDaysKey(todayKey, 13);
  const snapFrom = fromKey < refFrom ? fromKey : refFrom;
  const snapTo = toKey > refTo ? toKey : refTo;

  const [technicians, roster, orders, holidays] = await Promise.all([
    prisma.user.findMany({
      where: { is_active: true, role: { in: ['TECNICO', 'GESTIONADOR'] } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    loadRosterSnapshot(prisma as never, new Date(`${snapFrom}T00:00:00Z`), new Date(`${snapTo}T23:59:59Z`)),
    prisma.workOrder.findMany({
      where: {
        status: { in: [...OPEN_STATUSES] },
        scheduled_date: { gte: new Date(Date.parse(`${fromKey}T00:00:00Z`) - DAY_MS), lte: new Date(Date.parse(`${toKey}T23:59:59Z`) + DAY_MS) },
      },
      select: { scheduled_date: true, estimated_hours: true, status: true, accumulated_time_ms: true, last_resumed_at: true, started_at: true },
    }),
    prisma.holiday.findMany({
      where: { date: { gte: new Date(`${addDaysKey(fromKey, -1)}T00:00:00Z`), lte: new Date(`${addDaysKey(toKey, 1)}T23:59:59Z`) } },
      select: { name: true, date: true },
    }),
  ]);
  const holidayByKey = new Map(holidays.map((h) => [h.date.toISOString().slice(0, 10), h.name]));

  type DayStaff = { hours: number; techs: Array<{ id: string; name: string; code: string }>; day: number; night: number; known: boolean };
  const staffFor = (key: string): DayStaff => {
    const staff: DayStaff = { hours: 0, techs: [], day: 0, night: 0, known: false };
    for (const tech of technicians) {
      const rd = rosterDayFor(roster, tech.id, key, { hoursByCode, shiftEndByCode });
      if (rd.kind !== 'unknown') staff.known = true;
      if (rd.kind !== 'work' || !rd.code) continue;
      staff.hours += rd.hours;
      staff.techs.push({ id: tech.id, name: tech.name, code: rd.code });
      if (NOT_COVERING_CODES.has(rd.code)) continue;
      if (NIGHT_CODES.has(rd.code)) staff.night += 1;
      else staff.day += 1;
    }
    return staff;
  };

  // Días de la semana en que la planta trabaja y si usa turnos de noche (ventana de referencia).
  const workedWeekday = new Set<number>();
  let usesNight = false;
  for (let key = refFrom; key <= refTo; key = addDaysKey(key, 1)) {
    const staff = staffFor(key);
    if (staff.day + staff.night > 0) workedWeekday.add(new Date(`${key}T12:00:00Z`).getUTCDay());
    if (staff.night > 0) usesNight = true;
  }

  const orderByDay = new Map<string, { hours: number; count: number; unestimated: number }>();
  for (const wo of orders) {
    if (!wo.scheduled_date) continue;
    const key = plantDayKey(wo.scheduled_date);
    const entry = orderByDay.get(key) ?? { hours: 0, count: 0, unestimated: 0 };
    entry.count += 1;
    const remaining = remainingHours(wo.estimated_hours, realHours(wo as never, now));
    if (remaining == null) entry.unestimated += 1;
    else entry.hours += remaining;
    orderByDay.set(key, entry);
  }
  const projectedByDay = new Map<string, { hours: number; count: number; unestimated: number }>();
  for (const occ of projected) {
    const entry = projectedByDay.get(occ.date) ?? { hours: 0, count: 0, unestimated: 0 };
    entry.count += 1;
    if (occ.estimated_hours == null) entry.unestimated += 1;
    else entry.hours += occ.estimated_hours;
    projectedByDay.set(occ.date, entry);
  }

  const round = (n: number) => Math.round(n * 10) / 10;
  const days: PlanningDay[] = [];
  for (let key = fromKey; key <= toKey; key = addDaysKey(key, 1)) {
    const staff = staffFor(key);
    const holiday = holidayByKey.get(key) ?? null;
    const weekday = new Date(`${key}T12:00:00Z`).getUTCDay();
    let coverage: CoverageState;
    if (!staff.known) coverage = 'unknown';
    else if (holiday || !workedWeekday.has(weekday)) coverage = staff.day + staff.night > 0 ? 'ok' : 'rest';
    else if (staff.day + staff.night === 0) coverage = 'none';
    else if (usesNight && staff.night === 0) coverage = 'no_night';
    else if (staff.day === 0) coverage = 'no_day';
    else coverage = 'ok';

    const ord = orderByDay.get(key) ?? { hours: 0, count: 0, unestimated: 0 };
    const proj = projectedByDay.get(key) ?? { hours: 0, count: 0, unestimated: 0 };
    const load = ord.hours + proj.hours;
    days.push({
      date: key,
      capacity_hours: round(staff.hours),
      technicians: staff.techs,
      day_count: staff.day,
      night_count: staff.night,
      order_hours: round(ord.hours),
      orders_count: ord.count,
      unestimated_orders: ord.unestimated,
      projected_hours: round(proj.hours),
      projected_count: proj.count,
      unestimated_projected: proj.unestimated,
      load_hours: round(load),
      load_pct: staff.hours > 0 ? Math.round((load / staff.hours) * 100) : null,
      coverage,
      holiday,
    });
  }
  return days;
}

export interface PartsNeed {
  item_id: string;
  name: string;
  code: string | null;
  uom: string | null;
  required: number;
  stock: number;
  on_order: number;
  /** Lo que falta para cubrir lo requerido con el stock actual (0 = alcanza). */
  missing: number;
  /** Falta aun contando lo que viene en camino. */
  missing_after_orders: number;
  first_date: string;
  uses: Array<{ date: string; plan_id: string; plan_title: string; work_order_id: string | null; folio: number | null; quantity: number }>;
}

/**
 * Repuestos que piden los preventivos de los próximos `days` días: órdenes de plan abiertas
 * (lo que aún no se les ha surtido) y preventivos futuros. Compara contra el stock.
 */
export async function partsForecast(days = 7, now: Date = new Date()): Promise<PartsNeed[]> {
  const span = Math.min(60, Math.max(1, Math.round(days)));
  const todayKey = plantDayKey(now);
  const toKey = addDaysKey(todayKey, span - 1);
  const projected = await projectPlanOccurrences(todayKey, toKey, now);

  const openPlanOrders = await prisma.workOrder.findMany({
    where: {
      status: { in: [...OPEN_STATUSES] },
      maintenance_plan_id: { not: null },
      OR: [{ scheduled_date: null }, { scheduled_date: { lte: new Date(`${toKey}T23:59:59Z`) } }],
    },
    select: {
      id: true, folio: true, scheduled_date: true, created_at: true,
      maintenance_plan: {
        select: {
          id: true, title: true,
          required_items: { select: { quantity_required: true, item: { select: { id: true, name: true, internal_code: true, uom: true } } } },
        },
      },
    },
  });
  const orderIds = openPlanOrders.map((wo) => wo.id);
  const issued = orderIds.length
    ? await prisma.inventoryTransaction.groupBy({
        by: ['work_order_id', 'item_id'],
        where: { work_order_id: { in: orderIds } },
        _sum: { amount: true },
      })
    : [];
  const issuedKey = new Map(issued.map((row) => [`${row.work_order_id}:${row.item_id}`, -(row._sum.amount ?? 0)]));

  const needs = new Map<string, PartsNeed>();
  const add = (
    item: { id: string; name: string; internal_code?: string | null; code?: string | null; uom: string | null },
    quantity: number,
    use: PartsNeed['uses'][number]
  ) => {
    if (!(quantity > 1e-9)) return;
    const entry = needs.get(item.id) ?? {
      item_id: item.id, name: item.name, code: item.internal_code ?? item.code ?? null, uom: item.uom ?? null,
      required: 0, stock: 0, on_order: 0, missing: 0, missing_after_orders: 0, first_date: use.date, uses: [],
    };
    entry.required += quantity;
    if (use.date < entry.first_date) entry.first_date = use.date;
    entry.uses.push(use);
    needs.set(item.id, entry);
  };

  for (const wo of openPlanOrders) {
    const plan = wo.maintenance_plan;
    if (!plan) continue;
    const date = plantDayKey(wo.scheduled_date ?? wo.created_at);
    for (const req of plan.required_items) {
      const already = Math.max(0, issuedKey.get(`${wo.id}:${req.item.id}`) ?? 0);
      add(req.item, req.quantity_required - already, {
        date: date < todayKey ? todayKey : date, plan_id: plan.id, plan_title: plan.title,
        work_order_id: wo.id, folio: wo.folio, quantity: Math.max(0, req.quantity_required - already),
      });
    }
  }
  for (const occ of projected) {
    for (const item of occ.items) {
      add({ id: item.item_id, name: item.name, code: item.code, uom: item.uom }, item.quantity, {
        date: occ.date, plan_id: occ.plan_id, plan_title: occ.plan_title, work_order_id: null, folio: null, quantity: item.quantity,
      });
    }
  }
  if (needs.size === 0) return [];

  const ids = [...needs.keys()];
  const [items, onOrder] = await Promise.all([
    prisma.item.findMany({ where: { id: { in: ids } }, select: { id: true, stock: true } }),
    getOnOrderByItem(ids),
  ]);
  const stockById = new Map(items.map((it) => [it.id, it.stock]));
  const onOrderById = new Map(onOrder.map((entry) => [entry.item_id, entry.quantity]));
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const list = [...needs.values()].map((entry) => {
    const stock = stockById.get(entry.item_id) ?? 0;
    const coming = onOrderById.get(entry.item_id) ?? 0;
    const missing = Math.max(0, entry.required - stock);
    return {
      ...entry,
      required: r3(entry.required),
      stock: r3(stock),
      on_order: r3(coming),
      missing: r3(missing),
      missing_after_orders: r3(Math.max(0, entry.required - stock - coming)),
      uses: entry.uses.sort((a, b) => a.date.localeCompare(b.date)),
    };
  });
  list.sort((a, b) => Number(b.missing > 0) - Number(a.missing > 0) || a.first_date.localeCompare(b.first_date) || a.name.localeCompare(b.name));
  return list;
}

/** Registra el aviso si es nuevo. Devuelve false si ya se había enviado. */
async function claimNotice(key: string): Promise<boolean> {
  try {
    await prisma.planningNotice.create({ data: { key } });
    return true;
  } catch {
    return false;
  }
}

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
function dayLabel(key: string): string {
  const [y, m, d] = key.split('-');
  return `${WEEKDAYS[new Date(`${key}T12:00:00Z`).getUTCDay()]} ${d}/${m}/${y}`;
}

const fmtQty = (n: number) => String(Math.round(n * 100) / 100);

/**
 * Revisión diaria (8:50, hora de planta): avisa a Administradores y Gestionadores
 *  - de los días de los próximos 7 sin técnico programado (o sin turno de noche/día), y
 *  - de los repuestos que no alcanzan para los preventivos de los próximos 7 días.
 * Cada aviso se manda una sola vez (PlanningNotice).
 */
export async function runPlanningChecks(
  now: Date = new Date(),
  /** Avisos a revisar: turnos (módulo Horarios) y repuestos (módulo Inventario). */
  checks: { coverage?: boolean; parts?: boolean } = {}
): Promise<{ coverage: number; parts: number }> {
  const checkCoverage = checks.coverage !== false;
  const checkParts = checks.parts !== false;
  const todayKey = plantDayKey(now);
  const toKey = addDaysKey(todayKey, 6);
  const managers = await prisma.user.findMany({
    where: { is_active: true, role: { in: ['ADMINISTRADOR', 'GESTIONADOR'] } },
    select: { id: true },
  });
  const managerIds = managers.map((u) => u.id);
  let coverage = 0;
  let parts = 0;

  const projected = await projectPlanOccurrences(todayKey, toKey, now);
  const days = await buildPlanningDays(todayKey, toKey, projected, now);
  for (const day of checkCoverage ? days : []) {
    if (day.coverage !== 'none' && day.coverage !== 'no_night' && day.coverage !== 'no_day') continue;
    if (!(await claimNotice(`coverage:${day.date}:${day.coverage}`))) continue;
    const what =
      day.coverage === 'none' ? 'Nadie tiene turno programado ese día.'
        : day.coverage === 'no_night' ? 'Nadie tiene turno de noche programado ese día.'
          : 'Nadie tiene turno de día programado ese día.';
    await notifyUsers(managerIds, `Turno sin técnico: ${dayLabel(day.date)}`, `${what} Revisa Horarios.`, '/roster', `coverage-${day.date}`);
    coverage += 1;
  }

  const needs = checkParts ? await partsForecast(7, now) : [];
  for (const need of needs) {
    if (need.missing <= 0) continue;
    if (!(await claimNotice(`parts:${need.item_id}:${need.first_date}`))) continue;
    const uom = need.uom ? ` ${need.uom}` : '';
    const message = [
      need.code,
      `Se necesitan ${fmtQty(need.required)}${uom} para preventivos desde el ${dayLabel(need.first_date)}; hay ${fmtQty(need.stock)}${uom}`,
      need.on_order > 0 ? `en camino ${fmtQty(need.on_order)}${uom}` : null,
    ].filter(Boolean).join(' · ');
    await notifyUsers(managerIds, `No alcanza para preventivos: ${need.name}`, message, '/maintenance-plans?parts=1', `pm-parts-${need.item_id}`);
    parts += 1;
  }

  // Limpieza: los avisos viejos ya no se necesitan para evitar repetidos.
  await prisma.planningNotice.deleteMany({ where: { created_at: { lt: new Date(now.getTime() - 90 * DAY_MS) } } }).catch(() => undefined);
  return { coverage, parts };
}
