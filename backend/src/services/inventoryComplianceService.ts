/**
 * Cumplimiento de salidas de inventario por persona.
 *
 * Pregunta que responde: «¿quién está registrando las salidas de refacciones y quién no?».
 *
 * No basta con contar salidas: alguien que registra 1 salida y se salta 10 aparecería
 * «activo». Por eso se compara lo que cada persona registró contra el trabajo que hizo:
 *
 *  - OT cerradas en el periodo donde la persona estaba asignada.
 *  - De esas, cuántas tienen al menos una salida ligada (la haya capturado quien sea:
 *    si el supervisor registró por el técnico, la OT sí cuenta como registrada).
 *  - Cobertura = OT con salida ÷ OT cerradas, comparada contra la cobertura del equipo.
 *    No todas las OT llevan refacción (inspecciones, ajustes), así que la referencia es
 *    el propio equipo y no un 100 % fijo.
 *  - Los días de vacaciones, incapacidad, falta o permiso salen del módulo Horarios:
 *    quien no trabajó en el periodo aparece «Ausente» y no en rojo.
 *
 * El cálculo (`buildInventoryComplianceReport`) es una función pura para poder probarla;
 * `computeInventoryCompliance` solo carga los datos de la base.
 */
import prisma from '../config/prisma';
import { loadRosterSnapshot, rosterDayFor, type RosterSnapshot } from '../utils/rosterSchedule';
import { normalizePerformanceConfig } from '../utils/performanceConfig';

export type ComplianceStatus = 'green' | 'amber' | 'red' | 'idle' | 'absent';

export interface ComplianceRules {
  /** OT cerradas mínimas para juzgar la cobertura con confianza. */
  min_orders: number;
  /** Rojo si la cobertura es menor a este factor de la cobertura del equipo. */
  red_ratio: number;
  /** Ámbar si la cobertura es menor a este factor de la cobertura del equipo. */
  amber_ratio: number;
}

export const DEFAULT_COMPLIANCE_RULES: ComplianceRules = {
  min_orders: 3,
  red_ratio: 0.5,
  amber_ratio: 0.8,
};

const MAX_MISSING_ORDERS = 50;
const MAX_RECENT_OUTS = 15;
const DAY_MS = 24 * 60 * 60 * 1000;

const ABSENCE_LABELS: Record<string, string> = {
  V: 'vacaciones',
  I: 'incapacidad',
  F: 'falta',
  PSG: 'permiso',
  X: 'descanso o festivo',
};

// ---------------------------------------------------------------------------
// Entrada del cálculo (independiente de Prisma)
// ---------------------------------------------------------------------------

export interface CompliancePerson {
  id: string;
  name: string;
  role: string;
}

export interface ComplianceOrder {
  id: string;
  folio: number;
  title: string;
  completed_at: Date;
  maintenance_type: string;
  asset_name: string | null;
  technician_ids: string[];
  /** Usuarios que registraron salidas ligadas a esta OT (en cualquier fecha). */
  consumer_ids: string[];
}

export interface ComplianceMovement {
  id: string;
  user_id: string;
  amount: number;
  unit_cost: number | null;
  reason: string;
  created_at: Date;
  imported: boolean;
  item_code: string | null;
  item_name: string | null;
  work_order_id: string | null;
  work_order_folio: number | null;
  /** Técnicos asignados a la OT del movimiento (vacío si no hay OT). */
  work_order_technician_ids: string[];
}

export interface ComplianceUser {
  id: string;
  name: string;
  email: string;
  role: string;
  is_active: boolean;
  must_change_password: boolean;
}

export interface ComplianceInput {
  from: Date;
  to: Date;
  people: CompliancePerson[];
  orders: ComplianceOrder[];
  movements: ComplianceMovement[];
  /** Última salida y último movimiento de cada usuario, sin límite de fecha. */
  lastActivity: Record<string, { last_out: Date | null; last_movement: Date | null }>;
  /** Usuarios con movimientos en el periodo (para la sección de calidad del dato). */
  users: ComplianceUser[];
  roster: RosterSnapshot;
  hoursByCode: Record<string, number>;
  shiftEndByCode: Record<string, string>;
  rules?: ComplianceRules;
}

// ---------------------------------------------------------------------------
// Salida del cálculo
// ---------------------------------------------------------------------------

export interface ComplianceMissingOrder {
  id: string;
  folio: number;
  title: string;
  completed_at: string;
  maintenance_type: string;
  asset_name: string | null;
}

export interface ComplianceRecentOut {
  id: string;
  created_at: string;
  item_code: string | null;
  item_name: string | null;
  quantity: number;
  value: number;
  reason: string;
  work_order_id: string | null;
  work_order_folio: number | null;
  imported: boolean;
}

export interface ComplianceRow {
  user_id: string;
  name: string;
  role: string;
  status: ComplianceStatus;
  /** Explicación en una frase del estado (se muestra tal cual). */
  status_reason: string;
  small_sample: boolean;

  has_schedule: boolean;
  days_worked: number;
  days_absent: number;
  absences: Record<string, number>;

  orders_closed: number;
  orders_with_outs: number;
  orders_without_outs: number;
  /** OT de la persona cuya salida capturó otra persona (p. ej. el supervisor). */
  orders_covered_by_others: number;
  coverage_pct: number | null;
  /** Cobertura de la persona ÷ cobertura del equipo (1 = igual al equipo). */
  ratio_vs_team: number | null;

  outs: number;
  outs_value: number;
  outs_with_order: number;
  outs_without_order: number;
  /** Salidas que registró en OT donde no estaba asignado (capturó por otra persona). */
  outs_for_others: number;
  outs_imported: number;
  ins: number;
  days_with_outs: number;

  last_out_at: string | null;
  last_movement_at: string | null;
  days_since_last_out: number | null;

  missing_orders: ComplianceMissingOrder[];
  recent_outs: ComplianceRecentOut[];
}

export interface ComplianceOutsider {
  user_id: string;
  name: string;
  email: string;
  role: string;
  is_active: boolean;
  outs: number;
  ins: number;
  imported: number;
  /** Usuario inactivo que parece creado por la importación (posible correo mal escrito). */
  likely_auto_created: boolean;
}

export interface ComplianceReport {
  from: string;
  to: string;
  rules: ComplianceRules;
  summary: {
    people: number;
    green: number;
    amber: number;
    red: number;
    idle: number;
    absent: number;
    orders_closed: number;
    orders_with_outs: number;
    orders_without_outs: number;
    team_coverage_pct: number | null;
    outs: number;
    outs_value: number;
    outs_without_order: number;
    outs_imported: number;
  };
  rows: ComplianceRow[];
  data_quality: {
    outsiders: ComplianceOutsider[];
    outs_without_order_pct: number | null;
    imported_pct: number | null;
    people_without_schedule: number;
  };
  generated_at: string;
}

// ---------------------------------------------------------------------------
// Cálculo puro
// ---------------------------------------------------------------------------

const round = (value: number, decimals = 1): number => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

const pct = (part: number, total: number): number | null => (total > 0 ? round((part / total) * 100) : null);

const dayKey = (date: Date): string => date.toISOString().slice(0, 10);

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

const STATUS_ORDER: Record<ComplianceStatus, number> = { red: 0, amber: 1, green: 2, idle: 3, absent: 4 };

function describeAbsences(absences: Record<string, number>): string {
  const parts = Object.entries(absences)
    .filter(([, days]) => days > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([code, days]) => `${ABSENCE_LABELS[code] ?? code} ${plural(days, 'día', 'días')}`);
  return parts.join(', ');
}

/** Estado y explicación de una persona. Exportada para las pruebas. */
export function classifyCompliance(
  row: Pick<
    ComplianceRow,
    'orders_closed' | 'orders_with_outs' | 'orders_without_outs' | 'outs' | 'outs_without_order' | 'days_worked' | 'days_absent' | 'absences' | 'coverage_pct'
  >,
  teamCoveragePct: number | null,
  rules: ComplianceRules
): { status: ComplianceStatus; reason: string; ratio: number | null; small_sample: boolean } {
  const smallSample = row.orders_closed > 0 && row.orders_closed < rules.min_orders;

  if (row.orders_closed === 0) {
    if (row.outs > 0) {
      return {
        status: 'green',
        reason: `Registró ${plural(row.outs, 'salida', 'salidas')}; no tuvo OT cerradas en el periodo.`,
        ratio: null,
        small_sample: false,
      };
    }
    if (row.days_worked === 0 && row.days_absent > 0) {
      return {
        status: 'absent',
        reason: `No trabajó en el periodo (${describeAbsences(row.absences)}).`,
        ratio: null,
        small_sample: false,
      };
    }
    return {
      status: 'idle',
      reason: 'Sin OT cerradas ni salidas en el periodo: no hay nada que comparar.',
      ratio: null,
      small_sample: false,
    };
  }

  const coverage = row.coverage_pct ?? 0;
  const ratio = teamCoveragePct && teamCoveragePct > 0 ? round(coverage / teamCoveragePct, 2) : null;
  const closedText = plural(row.orders_closed, 'OT cerrada', 'OT cerradas');
  const looseOuts = row.outs_without_order > 0
    ? ` Tiene ${plural(row.outs_without_order, 'salida', 'salidas')} sin OT ligada.`
    : '';

  if (row.orders_with_outs === 0) {
    if (smallSample) {
      return {
        status: 'amber',
        reason: `${closedText} y ninguna con salida registrada; aún son pocas para concluir.${looseOuts}`,
        ratio,
        small_sample: true,
      };
    }
    return {
      status: 'red',
      reason: `${closedText} y ninguna con salida registrada.${looseOuts}`,
      ratio,
      small_sample: false,
    };
  }

  const coverageText = `Registró consumo en ${Math.round(coverage)} % de sus OT`;
  const teamText = teamCoveragePct !== null ? ` (equipo: ${Math.round(teamCoveragePct)} %)` : '';

  if (smallSample) {
    return {
      status: 'green',
      reason: `${coverageText}${teamText}; muestra pequeña (${closedText}).`,
      ratio,
      small_sample: true,
    };
  }

  if (ratio !== null && ratio < rules.red_ratio) {
    return {
      status: 'red',
      reason: `${coverageText}${teamText}: muy por debajo del equipo.${looseOuts}`,
      ratio,
      small_sample: false,
    };
  }
  if (ratio !== null && ratio < rules.amber_ratio) {
    return {
      status: 'amber',
      reason: `${coverageText}${teamText}: por debajo del equipo.${looseOuts}`,
      ratio,
      small_sample: false,
    };
  }
  return {
    status: 'green',
    reason: `${coverageText}${teamText}.`,
    ratio,
    small_sample: false,
  };
}

export function buildInventoryComplianceReport(input: ComplianceInput): ComplianceReport {
  const rules = input.rules ?? DEFAULT_COMPLIANCE_RULES;
  const { from, to } = input;
  const peopleIds = new Set(input.people.map((person) => person.id));

  // Días del periodo (claves YYYY-MM-DD, igual que Horarios).
  const days: string[] = [];
  for (let time = Date.parse(`${dayKey(from)}T00:00:00Z`); time <= to.getTime(); time += DAY_MS) {
    days.push(dayKey(new Date(time)));
  }

  // Cobertura del equipo: OT únicas cerradas por alguien del equipo evaluado.
  const teamOrders = input.orders.filter((order) => order.technician_ids.some((id) => peopleIds.has(id)));
  const teamOrdersWithOuts = teamOrders.filter((order) => order.consumer_ids.length > 0).length;
  const teamCoveragePct = pct(teamOrdersWithOuts, teamOrders.length);

  const outs = input.movements.filter((movement) => movement.amount < 0);
  const ins = input.movements.filter((movement) => movement.amount > 0);
  const now = to.getTime();

  const rows: ComplianceRow[] = input.people.map((person) => {
    // Horario: días trabajados y ausencias por tipo.
    let daysWorked = 0;
    let daysAbsent = 0;
    let hasSchedule = false;
    const absences: Record<string, number> = {};
    for (const day of days) {
      const rosterDay = rosterDayFor(input.roster, person.id, day, {
        hoursByCode: input.hoursByCode,
        shiftEndByCode: input.shiftEndByCode,
      });
      if (rosterDay.kind !== 'unknown' || rosterDay.code) hasSchedule = true;
      if (rosterDay.kind === 'work') daysWorked += 1;
      if (rosterDay.kind === 'absence' && rosterDay.code) {
        // El descanso/festivo (X) no cuenta como ausencia para «no trabajó».
        if (rosterDay.code !== 'X') daysAbsent += 1;
        absences[rosterDay.code] = (absences[rosterDay.code] ?? 0) + 1;
      }
    }

    const mineOrders = input.orders.filter((order) => order.technician_ids.includes(person.id));
    const withOuts = mineOrders.filter((order) => order.consumer_ids.length > 0);
    const withoutOuts = mineOrders
      .filter((order) => order.consumer_ids.length === 0)
      .sort((a, b) => b.completed_at.getTime() - a.completed_at.getTime());

    const myOuts = outs
      .filter((movement) => movement.user_id === person.id)
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
    const myIns = ins.filter((movement) => movement.user_id === person.id);
    const outsValue = myOuts.reduce((sum, movement) => sum + Math.abs(movement.amount) * (movement.unit_cost ?? 0), 0);
    const outsWithOrder = myOuts.filter((movement) => movement.work_order_id).length;
    const outsForOthers = myOuts.filter(
      (movement) => movement.work_order_id && !movement.work_order_technician_ids.includes(person.id)
    ).length;
    const daysWithOuts = new Set(myOuts.map((movement) => dayKey(movement.created_at))).size;

    const activity = input.lastActivity[person.id];
    const lastOut = activity?.last_out ?? null;
    const lastMovement = activity?.last_movement ?? null;

    const base = {
      orders_closed: mineOrders.length,
      orders_with_outs: withOuts.length,
      orders_without_outs: withoutOuts.length,
      coverage_pct: pct(withOuts.length, mineOrders.length),
      outs: myOuts.length,
      outs_without_order: myOuts.length - outsWithOrder,
      days_worked: daysWorked,
      days_absent: daysAbsent,
      absences,
    };
    const classification = classifyCompliance(base, teamCoveragePct, rules);

    return {
      user_id: person.id,
      name: person.name,
      role: person.role,
      status: classification.status,
      status_reason: classification.reason,
      small_sample: classification.small_sample,
      has_schedule: hasSchedule,
      ...base,
      ratio_vs_team: classification.ratio,
      orders_covered_by_others: withOuts.filter((order) => !order.consumer_ids.includes(person.id)).length,
      outs_value: round(outsValue, 2),
      outs_with_order: outsWithOrder,
      outs_for_others: outsForOthers,
      outs_imported: myOuts.filter((movement) => movement.imported).length,
      ins: myIns.length,
      days_with_outs: daysWithOuts,
      last_out_at: lastOut ? lastOut.toISOString() : null,
      last_movement_at: lastMovement ? lastMovement.toISOString() : null,
      days_since_last_out: lastOut ? Math.max(0, Math.floor((now - lastOut.getTime()) / DAY_MS)) : null,
      missing_orders: withoutOuts.slice(0, MAX_MISSING_ORDERS).map((order) => ({
        id: order.id,
        folio: order.folio,
        title: order.title,
        completed_at: order.completed_at.toISOString(),
        maintenance_type: order.maintenance_type,
        asset_name: order.asset_name,
      })),
      recent_outs: myOuts.slice(0, MAX_RECENT_OUTS).map((movement) => ({
        id: movement.id,
        created_at: movement.created_at.toISOString(),
        item_code: movement.item_code,
        item_name: movement.item_name,
        quantity: Math.abs(movement.amount),
        value: round(Math.abs(movement.amount) * (movement.unit_cost ?? 0), 2),
        reason: movement.reason,
        work_order_id: movement.work_order_id,
        work_order_folio: movement.work_order_folio,
        imported: movement.imported,
      })),
    };
  });

  rows.sort(
    (a, b) =>
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      b.orders_without_outs - a.orders_without_outs ||
      a.name.localeCompare(b.name, 'es')
  );

  // Calidad del dato: movimientos atribuidos a usuarios fuera del equipo evaluado.
  const outsiders: ComplianceOutsider[] = input.users
    .filter((user) => !peopleIds.has(user.id))
    .map((user) => {
      const mine = input.movements.filter((movement) => movement.user_id === user.id);
      const localPart = user.email.split('@')[0];
      return {
        user_id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        is_active: user.is_active,
        outs: mine.filter((movement) => movement.amount < 0).length,
        ins: mine.filter((movement) => movement.amount > 0).length,
        imported: mine.filter((movement) => movement.imported).length,
        likely_auto_created: !user.is_active && user.must_change_password && user.name === localPart,
      };
    })
    .filter((user) => user.outs + user.ins > 0)
    .sort((a, b) => Number(b.likely_auto_created) - Number(a.likely_auto_created) || b.outs - a.outs);

  const outsWithoutOrder = outs.filter((movement) => !movement.work_order_id).length;
  const teamOuts = rows.reduce((sum, row) => sum + row.outs, 0);

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    rules,
    summary: {
      people: rows.length,
      green: rows.filter((row) => row.status === 'green').length,
      amber: rows.filter((row) => row.status === 'amber').length,
      red: rows.filter((row) => row.status === 'red').length,
      idle: rows.filter((row) => row.status === 'idle').length,
      absent: rows.filter((row) => row.status === 'absent').length,
      orders_closed: teamOrders.length,
      orders_with_outs: teamOrdersWithOuts,
      orders_without_outs: teamOrders.length - teamOrdersWithOuts,
      team_coverage_pct: teamCoveragePct,
      outs: teamOuts,
      outs_value: round(rows.reduce((sum, row) => sum + row.outs_value, 0), 2),
      outs_without_order: rows.reduce((sum, row) => sum + row.outs_without_order, 0),
      outs_imported: rows.reduce((sum, row) => sum + row.outs_imported, 0),
    },
    rows,
    data_quality: {
      outsiders,
      outs_without_order_pct: pct(outsWithoutOrder, outs.length),
      imported_pct: pct(input.movements.filter((movement) => movement.imported).length, input.movements.length),
      people_without_schedule: rows.filter((row) => !row.has_schedule).length,
    },
    generated_at: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Carga desde la base
// ---------------------------------------------------------------------------

export async function computeInventoryCompliance(options: { from: Date; to: Date }): Promise<ComplianceReport> {
  const { from, to } = options;

  const [people, settings, roster, closedOrders, movements] = await Promise.all([
    prisma.user.findMany({
      where: { is_active: true, role: { in: ['TECNICO', 'GESTIONADOR'] } },
      select: { id: true, name: true, role: true },
      orderBy: { name: 'asc' },
    }),
    prisma.systemSettings.findFirst({ select: { performance_config: true } }),
    loadRosterSnapshot(prisma as any, from, to),
    prisma.workOrder.findMany({
      where: { status: 'FINALIZADO', completed_at: { gte: from, lte: to } },
      select: {
        id: true,
        folio: true,
        title: true,
        completed_at: true,
        maintenance_type: true,
        asset: { select: { name: true } },
        assigned_technicians: { select: { id: true } },
        // Salidas ligadas a la OT en cualquier fecha (pudo registrarse antes del cierre).
        inventory_transactions: { where: { amount: { lt: 0 } }, select: { user_id: true } },
      },
    }),
    prisma.inventoryTransaction.findMany({
      // Los ajustes por conteo físico no son consumo: no cuentan como salidas de nadie.
      where: { created_at: { gte: from, lte: to }, count_line: null },
      select: {
        id: true,
        user_id: true,
        amount: true,
        unit_cost: true,
        reason: true,
        created_at: true,
        external_id: true,
        work_order_id: true,
        item: { select: { internal_code: true, name: true } },
        work_order: { select: { folio: true, assigned_technicians: { select: { id: true } } } },
      },
    }),
  ]);

  const peopleIds = people.map((person) => person.id);
  const movementUserIds = [...new Set(movements.map((movement) => movement.user_id))];

  const [lastOuts, lastMovements, users] = await Promise.all([
    peopleIds.length
      ? prisma.inventoryTransaction.groupBy({
          by: ['user_id'],
          where: { user_id: { in: peopleIds }, amount: { lt: 0 }, count_line: null },
          _max: { created_at: true },
        })
      : Promise.resolve([]),
    peopleIds.length
      ? prisma.inventoryTransaction.groupBy({
          by: ['user_id'],
          where: { user_id: { in: peopleIds }, count_line: null },
          _max: { created_at: true },
        })
      : Promise.resolve([]),
    movementUserIds.length
      ? prisma.user.findMany({
          where: { id: { in: movementUserIds } },
          select: { id: true, name: true, email: true, role: true, is_active: true, must_change_password: true },
        })
      : Promise.resolve([]),
  ]);

  const lastActivity: ComplianceInput['lastActivity'] = {};
  for (const id of peopleIds) lastActivity[id] = { last_out: null, last_movement: null };
  for (const row of lastOuts) lastActivity[row.user_id].last_out = row._max.created_at ?? null;
  for (const row of lastMovements) lastActivity[row.user_id].last_movement = row._max.created_at ?? null;

  const config = normalizePerformanceConfig(settings?.performance_config);

  return buildInventoryComplianceReport({
    from,
    to,
    people,
    roster,
    hoursByCode: config.hours_by_code,
    shiftEndByCode: config.shift_end_by_code,
    orders: closedOrders.map((order) => ({
      id: order.id,
      folio: order.folio,
      title: order.title,
      completed_at: order.completed_at as Date,
      maintenance_type: order.maintenance_type,
      asset_name: order.asset?.name ?? null,
      technician_ids: order.assigned_technicians.map((tech) => tech.id),
      consumer_ids: [...new Set(order.inventory_transactions.map((tx) => tx.user_id))],
    })),
    movements: movements.map((movement) => ({
      id: movement.id,
      user_id: movement.user_id,
      amount: movement.amount,
      unit_cost: movement.unit_cost,
      reason: movement.reason,
      created_at: movement.created_at,
      imported: Boolean(movement.external_id),
      item_code: movement.item?.internal_code ?? null,
      item_name: movement.item?.name ?? null,
      work_order_id: movement.work_order_id,
      work_order_folio: movement.work_order?.folio ?? null,
      work_order_technician_ids: movement.work_order?.assigned_technicians.map((tech) => tech.id) ?? [],
    })),
    lastActivity,
    users: users.map((user) => ({ ...user, role: String(user.role) })),
  });
}
