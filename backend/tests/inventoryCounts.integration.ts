/**
 * Prueba de integración AISLADA del conteo físico de inventario.
 *
 * Verifica:
 *  A) Crear por ubicación: solo artículos activos de esa ubicación; un artículo ya en
 *     otro conteo abierto no se duplica.
 *  B) Permisos: un técnico no asignado no ve el conteo ni puede crearlo; el asignado
 *     cuenta a ciegas (no recibe existencias ni diferencias).
 *  C) Validación de cantidades (enteros) y borrar una captura.
 *  D) Movimientos durante el conteo: la diferencia se mide contra la existencia del
 *     momento de contar, y el ajuste se suma al stock vigente.
 *  E) El técnico no puede aplicar; dos aplicaciones simultáneas ajustan una sola vez,
 *     con cada ajuste ligado a su línea.
 *  F) Si el stock bajó tanto que el faltante ya no cabe, aplicar responde 409 y no
 *     cambia nada (todo o nada).
 *  G) Cancelar no ajusta; un conteo aplicado no se cancela.
 *  H) Los ajustes por conteo no cuentan como «salidas» en el Registro de salidas.
 *
 * Base temporal fiix_cmms_test_*; NUNCA toca la operativa.
 * Ejecutar desde backend/: bash scripts/run-inventory-counts-test.sh
 */
import assert from 'node:assert/strict';
import prisma from '../src/config/prisma';
import {
  applyCount,
  cancelCount,
  createCount,
  getCount,
  recordLine,
  submitCount,
  reopenCount,
} from '../src/controllers/inventoryCountController';
import { createTransaction } from '../src/controllers/inventoryController';
import { computeInventoryCompliance } from '../src/services/inventoryComplianceService';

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

type Handler = (req: any, res: any) => Promise<void>;
async function call(handler: Handler, userId: string, opts: { params?: any; body?: any; query?: any } = {}) {
  const res = makeRes();
  await handler({ user: { userId, role: 'X' }, params: opts.params ?? {}, body: opts.body ?? {}, query: opts.query ?? {} }, res);
  return res;
}

const stockOf = async (id: string) => (await prisma.item.findUniqueOrThrow({ where: { id } })).stock;

async function main() {
  const stamp = Date.now();
  const admin = await prisma.user.create({
    data: { name: 'Admin', email: `admin-cf-${stamp}@test.local`, password_hash: 'x', role: 'ADMINISTRADOR' },
  });
  const manager = await prisma.user.create({
    data: { name: 'Gestor', email: `gest-cf-${stamp}@test.local`, password_hash: 'x', role: 'GESTIONADOR' },
  });
  const tech = await prisma.user.create({
    data: { name: 'Técnico', email: `tec-cf-${stamp}@test.local`, password_hash: 'x', role: 'TECNICO' },
  });
  const other = await prisma.user.create({
    data: { name: 'Otro', email: `otro-cf-${stamp}@test.local`, password_hash: 'x', role: 'TECNICO' },
  });
  await prisma.rolePermission.upsert({
    where: { role: 'GESTIONADOR' },
    update: { permissions: { MANAGE_INVENTORY: true, REGISTER_INVENTORY_ENTRIES: true } },
    create: { role: 'GESTIONADOR', permissions: { MANAGE_INVENTORY: true, REGISTER_INVENTORY_ENTRIES: true } },
  });
  await prisma.rolePermission.upsert({
    where: { role: 'TECNICO' },
    update: { permissions: { MANAGE_INVENTORY: false } },
    create: { role: 'TECNICO', permissions: { MANAGE_INVENTORY: false } },
  });

  const shelf = await prisma.itemLocation.create({ data: { internal_id: `LOC-A-${stamp}`, name: 'Anaquel A' } });
  const otherShelf = await prisma.itemLocation.create({ data: { internal_id: `LOC-B-${stamp}`, name: 'Anaquel B' } });
  const mk = (code: string, stock: number, extra: Record<string, unknown> = {}) =>
    prisma.item.create({
      data: { internal_code: `${code}-${stamp}`, name: code, uom: 'PIEZAS', stock, purchase_cost: 100, location_id: shelf.id, ...extra },
    });
  const bearing = await mk('RODAMIENTO', 10);
  const belt = await mk('BANDA', 4);
  const seal = await mk('SELLO', 10);
  const grease = await mk('GRASA', 5);
  await mk('INACTIVO', 3, { is_active: false });
  await mk('OTRA-UBICACION', 3, { location_id: otherShelf.id });

  // ---- A) Crear por ubicación ----
  const created = await call(createCount, manager.id, {
    body: { location_id: shelf.id, assigned_to_id: tech.id, name: 'Anaquel A diciembre' },
  });
  assert.equal(created._status, 201, JSON.stringify(created._body));
  assert.equal(created._body.items, 4, 'solo los 4 activos del anaquel A');
  const countId: string = created._body.id;
  assert.equal(
    await prisma.appNotification.count({ where: { user_id: tech.id, link: `/inventory/counts/${countId}` } }),
    1,
    'se notifica a la persona asignada'
  );

  const duplicate = await call(createCount, manager.id, { body: { location_id: shelf.id } });
  assert.equal(duplicate._status, 400, 'los artículos ya están en un conteo abierto');
  console.log('  ✓ A: crea por ubicación (4 artículos activos) y no duplica artículos en conteos abiertos');

  // ---- B) Permisos y conteo ciego ----
  assert.equal((await call(getCount, other.id, { params: { id: countId } }))._status, 403);
  assert.equal((await call(createCount, tech.id, { body: { location_id: otherShelf.id } }))._status, 403);
  const blindView = await call(getCount, tech.id, { params: { id: countId } });
  assert.equal(blindView._status, 200);
  assert.equal(blindView._body.can_count, true);
  assert.ok(blindView._body.lines.every((line: any) => line.system_qty === undefined && line.expected_qty === undefined));
  assert.equal(blindView._body.count.summary.accuracy_pct, undefined, 'el técnico no ve la exactitud');
  console.log('  ✓ B: técnico ajeno → 403; asignado cuenta a ciegas (sin existencias ni diferencias)');

  const lineOf = (body: any, itemId: string) => body.lines.find((line: any) => line.item.id === itemId);
  const lines = blindView._body.lines;

  // ---- C) Validación ----
  const decimal = await call(recordLine, tech.id, {
    params: { id: countId, lineId: lineOf(blindView._body, bearing.id).id },
    body: { counted_qty: 2.5 },
  });
  assert.equal(decimal._status, 400, 'artículo entero no acepta decimales');
  const negative = await call(recordLine, tech.id, {
    params: { id: countId, lineId: lineOf(blindView._body, bearing.id).id },
    body: { counted_qty: -1 },
  });
  assert.equal(negative._status, 400);
  console.log('  ✓ C: rechaza decimales en artículos enteros y cantidades negativas');

  // ---- D) Movimientos durante el conteo ----
  // Sello: salida de 2 ANTES de contar → existencia 8; se cuentan 8 → sin diferencia falsa.
  const out1 = await call(createTransaction, manager.id, { body: { item_id: seal.id, amount: -2, reason: 'Consumo' } });
  assert.ok([200, 201].includes(out1._status), JSON.stringify(out1._body));
  const record = async (itemId: string, qty: number | null) => {
    const res = await call(recordLine, tech.id, { params: { id: countId, lineId: lineOf(blindView._body, itemId).id }, body: { counted_qty: qty } });
    assert.equal(res._status, 200, JSON.stringify(res._body));
    return res._body.line;
  };
  await record(seal.id, 8);
  await record(bearing.id, 8); // sistema 10 → faltan 2
  await record(belt.id, 6); // sistema 4 → sobran 2
  await record(grease.id, 1);
  await record(grease.id, null); // borra la captura: queda sin contar
  // Rodamiento: salida de 3 DESPUÉS de contar → existencia 7. Al aplicar debe quedar 5.
  await call(createTransaction, manager.id, { body: { item_id: bearing.id, amount: -3, reason: 'Consumo' } });

  const managerView = await call(getCount, manager.id, { params: { id: countId } });
  const sealLine = lineOf(managerView._body, seal.id);
  assert.equal(sealLine.system_qty, 8);
  assert.equal(sealLine.variance, 0, 'la salida previa al conteo no aparece como faltante');
  assert.equal(lineOf(managerView._body, bearing.id).variance, -2);
  assert.equal(lineOf(managerView._body, belt.id).variance, 2);
  assert.equal(lineOf(managerView._body, grease.id).counted_qty, null);
  const summary = managerView._body.count.summary;
  assert.equal(summary.counted, 3);
  assert.equal(summary.pending, 1);
  assert.equal(summary.accuracy_pct, 33.3);
  assert.equal(summary.shortage_value, 200);
  assert.equal(summary.surplus_value, 200);
  console.log('  ✓ D: diferencias contra la existencia al contar (sello 0, rodamiento −2, banda +2); captura borrable');

  // ---- E) Enviar, permisos de aplicar y doble aplicación ----
  assert.equal((await call(applyCount, manager.id, { params: { id: countId } }))._status, 409, 'aplicar exige revisión');
  assert.equal((await call(submitCount, tech.id, { params: { id: countId } }))._status, 200);
  assert.equal((await call(recordLine, tech.id, { params: { id: countId, lineId: lines[0].id }, body: { counted_qty: 1 } }))._status, 409, 'en revisión el técnico ya no captura');
  assert.equal((await call(applyCount, tech.id, { params: { id: countId } }))._status, 403);

  const [first, second] = await Promise.all([
    call(applyCount, manager.id, { params: { id: countId } }),
    call(applyCount, admin.id, { params: { id: countId } }),
  ]);
  const statuses = [first._status, second._status].sort();
  assert.deepEqual(statuses, [200, 409], `una sola aplicación gana (${statuses})`);
  const applied = first._status === 200 ? first._body : second._body;
  assert.equal(applied.adjusted, 2);
  assert.equal(await stockOf(bearing.id), 5, 'rodamiento: 7 vigente − 2 de faltante');
  assert.equal(await stockOf(belt.id), 6);
  assert.equal(await stockOf(seal.id), 8);
  assert.equal(await stockOf(grease.id), 5, 'sin contar → sin ajuste');
  const adjustments = await prisma.inventoryTransaction.findMany({ where: { count_line: { isNot: null } } });
  assert.equal(adjustments.length, 2);
  assert.ok(adjustments.every((tx) => tx.reason.startsWith('Ajuste por conteo físico CF-')));
  const finalView = await call(getCount, tech.id, { params: { id: countId } });
  assert.equal(finalView._body.count.status, 'APLICADO');
  assert.equal(lineOf(finalView._body, bearing.id).variance, -2, 'aplicado: el técnico ya ve el resultado');
  console.log('  ✓ E: técnico no aplica; dos aplicaciones simultáneas → 1 ajuste por línea (rodamiento 5, banda 6)');

  // ---- F) Faltante que ya no cabe → 409 sin cambios ----
  const c2 = await call(createCount, admin.id, { body: { item_ids: [grease.id] } });
  assert.equal(c2._status, 201);
  const c2View = await call(getCount, admin.id, { params: { id: c2._body.id } });
  await call(recordLine, admin.id, { params: { id: c2._body.id, lineId: c2View._body.lines[0].id }, body: { counted_qty: 1 } }); // faltan 4
  await call(createTransaction, admin.id, { body: { item_id: grease.id, amount: -3, reason: 'Consumo' } }); // vigente 2
  await call(submitCount, admin.id, { params: { id: c2._body.id } });
  const conflict = await call(applyCount, admin.id, { params: { id: c2._body.id } });
  assert.equal(conflict._status, 409);
  assert.equal(conflict._body.details.length, 1);
  assert.equal(await stockOf(grease.id), 2, 'nada cambió');
  assert.equal((await prisma.inventoryCount.findUniqueOrThrow({ where: { id: c2._body.id } })).status, 'EN_REVISION');
  // Reabrir, recontar y aplicar.
  assert.equal((await call(reopenCount, admin.id, { params: { id: c2._body.id } }))._status, 200);
  await call(recordLine, admin.id, { params: { id: c2._body.id, lineId: c2View._body.lines[0].id }, body: { counted_qty: 1 } }); // sistema 2 → −1
  await call(submitCount, admin.id, { params: { id: c2._body.id } });
  assert.equal((await call(applyCount, admin.id, { params: { id: c2._body.id } }))._status, 200);
  assert.equal(await stockOf(grease.id), 1);
  console.log('  ✓ F: faltante mayor al stock vigente → 409 sin cambios; reabrir, recontar y aplicar funciona');

  // ---- G) Cancelar ----
  const c3 = await call(createCount, admin.id, { body: { location_id: otherShelf.id } });
  assert.equal(c3._status, 201);
  assert.equal((await call(cancelCount, admin.id, { params: { id: c3._body.id } }))._status, 200);
  assert.equal((await call(cancelCount, admin.id, { params: { id: countId } }))._status, 409, 'un aplicado no se cancela');
  const c4 = await call(createCount, admin.id, { body: { location_id: otherShelf.id } });
  assert.equal(c4._status, 201, 'al cancelar, el artículo vuelve a estar disponible');
  console.log('  ✓ G: cancelar no ajusta y libera los artículos; un conteo aplicado no se cancela');

  // ---- H) Registro de salidas ignora los ajustes ----
  const report = await computeInventoryCompliance({ from: new Date(Date.now() - 86400000), to: new Date(Date.now() + 60000) });
  const managerRow = report.rows.find((row) => row.user_id === manager.id);
  assert.ok(managerRow);
  assert.equal(managerRow!.outs, 2, 'solo las 2 salidas manuales del gestor, no el ajuste por conteo');
  console.log('  ✓ H: los ajustes por conteo no cuentan como salidas en el Registro de salidas');

  console.log('\nTodas las comprobaciones de conteo físico pasaron ✔');
}

main()
  .then(async () => {
    await prisma.$disconnect();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error(err);
    await prisma.$disconnect().catch(() => undefined);
    process.exit(1);
  });
