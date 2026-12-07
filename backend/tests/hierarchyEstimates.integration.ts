/**
 * Prueba de integración AISLADA: jerarquía de equipos y horas estimadas.
 *
 * Jerarquía
 *  A) Alta con equipo padre; la ruta del componente sale completa.
 *  B) Se rechazan ciclos, pertenecer a sí mismo y padres inexistentes.
 *  C) Cambiar de padre deja historial (nombres, usuario, motivo) y bitácora;
 *     editar otro dato no genera movimiento.
 *  D) Totales: «solo este equipo» vs «con sus componentes» (OT, paros,
 *     refacciones, costos externos, horas de paro).
 *  E) Borrar un equipo padre deja a sus componentes como principales y lo anota.
 *
 * Horas estimadas
 *  F) Alta de OT con estimación (acepta coma); el técnico no puede estimar;
 *     valores inválidos → 400. Endpoint de estimación: permisos y validación.
 *  G) El preventivo copia su estimación a la OT que genera; con 3 OT cerradas
 *     detecta si está subestimado y sugiere; «usar sugerencia» corrige solo las
 *     OT pendientes del plan.
 *  H) Carga de trabajo: horas comprometidas = lo que falta de OT estimadas.
 *  I) Desempeño: eficiencia = estimado ÷ real.
 *
 * Base temporal fiix_cmms_test_*; NUNCA toca la operativa.
 * Ejecutar desde backend/: bash scripts/run-hierarchy-estimates-test.sh
 */
import assert from 'node:assert/strict';
import prisma from '../src/config/prisma';
import { createAsset, deleteAsset, updateAsset } from '../src/controllers/assetController';
import { getAssetHierarchy, moveAssetParent } from '../src/controllers/assetHierarchyController';
import { createWorkOrder } from '../src/controllers/workOrderController';
import { updateWorkOrderEstimate } from '../src/controllers/workOrderEstimateController';
import {
  createMaintenancePlan,
  getMaintenancePlans,
  updateMaintenancePlanEstimate,
} from '../src/controllers/maintenanceController';
import { checkAndGenerateMaintenanceOrders } from '../src/utils/cronJobs';
import { getWorkload } from '../src/controllers/workloadController';
import { computeTeamReport } from '../src/services/performanceService';

function makeRes() {
  const res: any = { _status: 0, _body: undefined };
  res.status = (code: number) => {
    res._status = code;
    return res;
  };
  res.json = (body: unknown) => {
    if (res._status === 0) res._status = 200;
    res._body = body;
    return res;
  };
  return res;
}

type Handler = (req: any, res: any) => Promise<unknown>;
async function call(
  handler: Handler,
  user: { id: string; role: string },
  opts: { params?: any; body?: any; query?: any } = {}
) {
  const res = makeRes();
  await handler({ user: { userId: user.id, role: user.role }, params: opts.params ?? {}, body: opts.body ?? {}, query: opts.query ?? {} }, res);
  return res;
}

const HOUR = 3_600_000;

async function main() {
  const stamp = Date.now();
  const admin = await prisma.user.create({
    data: { name: 'Admin', email: `admin-he-${stamp}@test.local`, password_hash: 'x', role: 'ADMINISTRADOR' },
  });
  const manager = await prisma.user.create({
    data: { name: 'Gestor', email: `gest-he-${stamp}@test.local`, password_hash: 'x', role: 'GESTIONADOR' },
  });
  const tech = await prisma.user.create({
    data: { name: 'Técnica Ana', email: `tec-he-${stamp}@test.local`, password_hash: 'x', role: 'TECNICO' },
  });
  const A = { id: admin.id, role: 'ADMINISTRADOR' };
  const G = { id: manager.id, role: 'GESTIONADOR' };
  const T = { id: tech.id, role: 'TECNICO' };

  const zone = await prisma.zone.create({ data: { name: `Zona HE ${stamp}`, has_sections: false } });
  const newAsset = async (name: string, parentId?: string | null) => {
    const res = await call(createAsset, A, {
      body: { name, brand: 'X', model: 'Y', status: 'OPERATIVO', zone_id: zone.id, asset_kind: 'FIJO', parent_id: parentId ?? '' },
    });
    assert.equal(res._status, 201, JSON.stringify(res._body));
    return res._body as { id: string; name: string; internal_code: string; parent: { id: string } | null };
  };

  // ---- A) Alta con padre ----
  const line = await newAsset('Línea de envasado');
  const pump = await newAsset('Bomba de llenado', line.id);
  const motor = await newAsset('Motor bomba', pump.id);
  const pump2 = await newAsset('Bomba de respaldo', line.id);
  assert.equal(pump.parent?.id, line.id);
  const motorTree = await call(getAssetHierarchy, A, { params: { id: motor.id }, query: {} });
  assert.equal(motorTree._status, 200, JSON.stringify(motorTree._body));
  assert.deepEqual(motorTree._body.path.map((node: any) => node.name), ['Línea de envasado', 'Bomba de llenado']);
  console.log('  ✓ A: alta con equipo padre y ruta completa del componente');

  // ---- B) Validaciones ----
  const cycle = await call(updateAsset, A, { params: { id: line.id }, body: { parent_id: motor.id } });
  assert.equal(cycle._status, 400);
  assert.match(cycle._body.error, /ciclo/);
  assert.equal((await call(updateAsset, A, { params: { id: line.id }, body: { parent_id: line.id } }))._status, 400);
  assert.equal(
    (await call(updateAsset, A, { params: { id: line.id }, body: { parent_id: '00000000-0000-0000-0000-000000000000' } }))._status,
    400
  );
  console.log('  ✓ B: rechaza ciclos, sí mismo y padres inexistentes');

  // ---- C) Mover con historial ----
  const moved = await call(updateAsset, A, {
    params: { id: motor.id },
    body: { parent_id: pump2.id, move_note: 'Falla de la bomba 1' },
  });
  assert.equal(moved._status, 200, JSON.stringify(moved._body));
  assert.equal(moved._body.parent.id, pump2.id);
  const moves = await prisma.assetMove.findMany({ where: { asset_id: motor.id } });
  assert.equal(moves.length, 1);
  assert.equal(moves[0].from_parent_id, pump.id);
  assert.equal(moves[0].to_parent_id, pump2.id);
  assert.match(moves[0].from_parent_name ?? '', /Bomba de llenado/);
  assert.equal(moves[0].note, 'Falla de la bomba 1');
  assert.equal(moves[0].moved_by_id, admin.id);
  assert.equal(await prisma.auditLog.count({ where: { action: 'ASSET_PARENT_CHANGED', entity_id: motor.id } }), 1);
  await call(updateAsset, A, { params: { id: motor.id }, body: { description: 'Motor 5 HP' } });
  assert.equal(await prisma.assetMove.count({ where: { asset_id: motor.id } }), 1, 'editar otro dato no mueve');
  console.log('  ✓ C: cambiar de padre deja historial y bitácora; editar otros datos no');

  // ---- D) Totales de la familia ----
  const item = await prisma.item.create({
    data: { internal_code: `REF-${stamp}`, name: 'Rodamiento', uom: 'PIEZAS', stock: 10, purchase_cost: 100 },
  });
  const wo = (assetId: string, extra: Record<string, unknown> = {}) =>
    prisma.workOrder.create({
      data: { title: 'OT', asset_id: assetId, status: 'FINALIZADO', created_by_id: admin.id, completed_at: new Date(), ...extra },
    });
  const motorWo = await wo(motor.id, { maintenance_type: 'CORRECTIVO', machine_stopped: true, accumulated_time_ms: BigInt(2 * HOUR) });
  await wo(pump2.id, { maintenance_type: 'PREVENTIVO' });
  await wo(line.id, { maintenance_type: 'CORRECTIVO' });
  await prisma.workOrder.create({ data: { title: 'Anulada', asset_id: motor.id, status: 'ANULADO', created_by_id: admin.id } });
  await prisma.inventoryTransaction.create({
    data: { item_id: item.id, user_id: admin.id, amount: -2, unit_cost: 100, work_order_id: motorWo.id, reason: 'Salida OT' },
  });
  await prisma.workOrderCost.create({ data: { work_order_id: motorWo.id, amount: 500 } });
  await prisma.assetDowntime.create({
    data: { asset_id: motor.id, started_at: new Date(Date.now() - 3 * HOUR), ended_at: new Date(Date.now() - HOUR) },
  });

  const lineTree = await call(getAssetHierarchy, A, { params: { id: line.id }, query: { period: '90' } });
  assert.equal(lineTree._status, 200);
  const { own, family } = lineTree._body.totals;
  assert.equal(lineTree._body.components, 3);
  assert.equal(own.total_wos, 1, 'solo la OT de la línea');
  assert.equal(family.total_wos, 3, 'línea + bomba 2 + motor (sin la anulada)');
  assert.equal(family.corrective_wos, 2);
  assert.equal(family.stoppages, 1);
  assert.equal(family.parts_cost, 200);
  assert.equal(family.external_cost, 500);
  assert.equal(family.total_cost, 700);
  assert.equal(family.downtime_hours, 2);
  assert.equal(family.labor_hours, 2);
  assert.ok(lineTree._body.totals.family_mtbf_hours > 0);
  const pump2Node = lineTree._body.tree.children.find((node: any) => node.id === pump2.id);
  assert.equal(pump2Node.rollup.total_cost, 700, 'la bomba 2 suma el costo del motor que ahora tiene');
  assert.equal(pump2Node.own.total_cost, 0);
  assert.equal(lineTree._body.can_manage, true);
  assert.equal(lineTree._body.recent_orders.filter((order: any) => order.is_component).length, 2);
  console.log('  ✓ D: totales del equipo solo vs con sus componentes (OT, paros, costos, horas)');

  // ---- E) Borrar el padre ----
  const temp = await newAsset('Soporte temporal');
  const child = await newAsset('Pieza del soporte', temp.id);
  const deleted = await call(deleteAsset, A, { params: { id: temp.id } });
  assert.equal(deleted._status, 200, JSON.stringify(deleted._body));
  assert.equal((await prisma.asset.findUniqueOrThrow({ where: { id: child.id } })).parent_id, null);
  const orphanMove = await prisma.assetMove.findFirstOrThrow({ where: { asset_id: child.id } });
  assert.match(orphanMove.note ?? '', /eliminó/);
  console.log('  ✓ E: al borrar un equipo padre, sus componentes quedan como principales con constancia');

  // ---- E2) Mover desde la jerarquía: funciona con activos antiguos sin zona ----
  const legacy = await prisma.asset.create({
    data: { internal_code: `LEG-${stamp}`, name: 'Reductor antiguo', brand: 'X', model: 'Y', status: 'OPERATIVO' },
  });
  const legacyMove = await call(moveAssetParent, A, { params: { id: legacy.id }, body: { parent_id: pump.id, note: 'Inventario de equipos' } });
  assert.equal(legacyMove._status, 200, JSON.stringify(legacyMove._body));
  assert.equal(legacyMove._body.changed, true);
  const legacyAfter = await prisma.asset.findUniqueOrThrow({ where: { id: legacy.id } });
  assert.equal(legacyAfter.parent_id, pump.id);
  assert.equal(legacyAfter.internal_code, `LEG-${stamp}`, 'no cambia el código');
  const same = await call(moveAssetParent, A, { params: { id: legacy.id }, body: { parent_id: pump.id } });
  assert.equal(same._body.changed, false, 'mismo padre: no registra nada');
  assert.equal(await prisma.assetMove.count({ where: { asset_id: legacy.id } }), 1);
  assert.equal((await call(moveAssetParent, A, { params: { id: line.id }, body: { parent_id: legacy.id } }))._status, 400, 'ciclo');
  const toRoot = await call(moveAssetParent, A, { params: { id: legacy.id }, body: { parent_id: null } });
  assert.equal(toRoot._body.parent_id, null);
  console.log('  ✓ E2: cambiar de padre desde la jerarquía (también sin zona), sin duplicar historial y sin ciclos');

  // ---- F) OT con horas estimadas ----
  const woBody = { title: 'Cambiar sello', asset_id: pump.id, zone_id: zone.id, requester_name: 'Producción', estimated_hours: '1,5' };
  const createdWo = await call(createWorkOrder, G, { body: woBody });
  assert.equal(createdWo._status, 201, String(createdWo._body?.error ?? createdWo._status));
  assert.equal(createdWo._body.estimated_hours, 1.5);
  const techWo = await call(createWorkOrder, T, { body: { ...woBody, estimated_hours: '3' } });
  assert.equal(techWo._status, 201);
  assert.equal(techWo._body.estimated_hours, null, 'el técnico no estima');
  assert.equal((await call(createWorkOrder, G, { body: { ...woBody, estimated_hours: '0' } }))._status, 400);

  assert.equal((await call(updateWorkOrderEstimate, T, { params: { id: techWo._body.id }, body: { estimated_hours: 2 } }))._status, 403);
  assert.equal((await call(updateWorkOrderEstimate, G, { params: { id: techWo._body.id }, body: { estimated_hours: 2000 } }))._status, 400);
  const estimated = await call(updateWorkOrderEstimate, G, { params: { id: techWo._body.id }, body: { estimated_hours: 2 } });
  assert.equal(estimated._status, 200);
  assert.equal(estimated._body.estimated_hours, 2);
  const cleared = await call(updateWorkOrderEstimate, G, { params: { id: createdWo._body.id }, body: { estimated_hours: null } });
  assert.equal(cleared._body.estimated_hours, null);
  assert.ok(await prisma.auditLog.count({ where: { action: 'WORK_ORDER_ESTIMATE_CHANGED' } }) >= 2);
  console.log('  ✓ F: OT con estimación (coma decimal), el técnico no estima, validación y permisos');

  // ---- G) Preventivo: copia, tamaño y sugerencia ----
  const plan = await call(createMaintenancePlan, A, {
    body: {
      title: 'Lubricar bomba',
      asset_id: pump.id,
      frequency_type: 'SEMANAS',
      frequency_value: 1,
      days_in_advance: 30,
      estimated_hours: 2,
      next_due_date: new Date(Date.now() + 2 * 24 * HOUR).toISOString(),
    },
  });
  assert.equal(plan._status, 201, JSON.stringify(plan._body));
  await checkAndGenerateMaintenanceOrders();
  const generated = await prisma.workOrder.findFirstOrThrow({ where: { maintenance_plan_id: plan._body.id } });
  assert.equal(generated.estimated_hours, 2, 'la OT del preventivo hereda la estimación');
  assert.equal(generated.status, 'PENDIENTE');

  for (const hours of [3, 3.2, 2.9]) {
    await wo(pump.id, { maintenance_plan_id: plan._body.id, maintenance_type: 'PREVENTIVO', estimated_hours: 2, accumulated_time_ms: BigInt(Math.round(hours * HOUR)) });
  }
  const plans = await call(getMaintenancePlans, A);
  const labor = plans._body.find((item: any) => item.id === plan._body.id).labor;
  assert.equal(labor.sizing, 'SUBESTIMADO');
  assert.equal(labor.samples, 3);
  assert.equal(labor.suggested_hours, 3);
  const apply = await call(updateMaintenancePlanEstimate, A, {
    params: { id: plan._body.id },
    body: { estimated_hours: 3, apply_to_open: true },
  });
  assert.equal(apply._status, 200);
  assert.equal(apply._body.updated_orders, 1, 'solo la OT pendiente');
  assert.equal((await prisma.workOrder.findUniqueOrThrow({ where: { id: generated.id } })).estimated_hours, 3);
  assert.equal(
    await prisma.workOrder.count({ where: { maintenance_plan_id: plan._body.id, status: 'FINALIZADO', estimated_hours: 2 } }),
    3,
    'las cerradas conservan su estimación original'
  );
  console.log('  ✓ G: el preventivo copia la estimación, detecta subestimación y la sugerencia corrige solo pendientes');

  // ---- H) Carga de trabajo ----
  await prisma.workOrder.create({
    data: {
      title: 'En proceso',
      asset_id: pump.id,
      status: 'EN_PROCESO',
      created_by_id: admin.id,
      estimated_hours: 4,
      accumulated_time_ms: BigInt(HOUR),
      started_at: new Date(Date.now() - 3 * HOUR),
      last_resumed_at: new Date(Date.now() - 2 * HOUR),
      assigned_technicians: { connect: [{ id: tech.id }] },
    },
  });
  await prisma.workOrder.create({
    data: { title: 'Sin estimar', asset_id: pump.id, status: 'PENDIENTE', created_by_id: admin.id, assigned_technicians: { connect: [{ id: tech.id }] } },
  });
  const workload = await call(getWorkload, A, { query: { days: 7 } });
  assert.equal(workload._status, 200, JSON.stringify(workload._body));
  const techRow = workload._body.rows.find((row: any) => row.user_id === tech.id);
  // 4 h estimadas − (1 h acumulada + 2 h del tramo en curso) = 1 h.
  assert.ok(Math.abs(techRow.committed_hours - 1) < 0.05, `comprometidas ${techRow.committed_hours}`);
  assert.equal(techRow.unestimated_wos, 1);
  const inProgress = techRow.orders.find((order: any) => order.title === 'En proceso');
  assert.equal(inProgress.estimated_hours, 4);
  assert.ok(Math.abs(inProgress.real_hours - 3) < 0.05);
  console.log('  ✓ H: carga comprometida = lo que falta de las OT estimadas (incluye el tramo en curso)');

  // ---- I) Eficiencia en Desempeño ----
  await prisma.workOrder.create({
    data: {
      title: 'Cerrada estimada',
      asset_id: pump.id,
      status: 'FINALIZADO',
      created_by_id: admin.id,
      started_at: new Date(Date.now() - 3 * HOUR),
      completed_at: new Date(),
      estimated_hours: 2,
      accumulated_time_ms: BigInt(2.5 * HOUR),
      assigned_technicians: { connect: [{ id: tech.id }] },
    },
  });
  const report = await computeTeamReport({
    from: new Date(Date.now() - 24 * HOUR),
    to: new Date(Date.now() + HOUR),
    compare: 'all' as any,
  });
  const perf = report.rows.find((row) => row.user_id === tech.id)!;
  assert.equal(perf.estimate_sample, 1);
  assert.equal(perf.efficiency_pct, 80);
  assert.ok(report.summary.team_efficiency_pct != null);
  console.log('  ✓ I: eficiencia del técnico = estimado ÷ real (2 h / 2.5 h = 80 %)');

  console.log('\nTodas las comprobaciones de jerarquía y horas estimadas pasaron ✔');
}

main()
  .catch((error) => {
    console.error('✗ Falló la prueba:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
