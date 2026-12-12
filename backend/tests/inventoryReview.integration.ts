/**
 * Prueba de integración AISLADA de la revisión de inventario (stock descuadrado, copias de imports
 * antiguos, dobles capturas y su corrección). Base temporal `manvik_test_*`.
 * Ejecutar desde backend/: bash scripts/run-inventory-review-test.sh
 */
import assert from 'node:assert/strict';
import prisma from '../src/config/prisma';
import {
  buildInventoryReview,
  recalcInventoryStock,
  removeDuplicateMovements,
} from '../src/controllers/inventoryReviewController';
import { getItems } from '../src/controllers/inventoryController';

function mockRes() {
  const out: { status: number; body: any } = { status: 200, body: null };
  const res: any = {
    status(code: number) {
      out.status = code;
      return res;
    },
    json(body: unknown) {
      out.body = body;
      return res;
    },
  };
  return { res, out };
}

async function main() {
  if (!(process.env.DATABASE_URL ?? '').includes('manvik_test')) throw new Error('Negado: no es base de prueba');

  const admin = await prisma.user.create({
    data: { name: 'Admin', email: `adm-rev-${Date.now()}@test.local`, password_hash: 'x', role: 'ADMINISTRADOR' },
  });
  const req = (body: unknown): any => ({ body, user: { userId: admin.id, role: 'ADMINISTRADOR' } });
  const d0 = new Date('2026-03-31T13:52:00Z');

  // A: copia vieja con acento de un movimiento de AppSheet (caso MTTO-0168). Stock guardado = 35.
  const a = await prisma.item.create({ data: { internal_code: 'REV-A', name: 'Conector', uom: 'PZA', stock: 35 } });
  await prisma.inventoryTransaction.createMany({
    data: [
      { item_id: a.id, user_id: admin.id, amount: 39, reason: 'Compra', created_at: d0, external_id: 'INV:a0' },
      { item_id: a.id, user_id: admin.id, amount: -4, reason: 'PARA LA CAJA DE RAUL', created_at: d0, external_id: 'INV:a1' },
      { item_id: a.id, user_id: admin.id, amount: -4, reason: 'PARA LA CAJA DE RAÚL', created_at: d0 },
    ],
  });
  // B: doble captura en la app (mismo usuario, 3 min) y una salida igual pero de otro día (no cuenta).
  const b = await prisma.item.create({ data: { internal_code: 'REV-B', name: 'Banda', uom: 'PZA', stock: 7 } });
  await prisma.inventoryTransaction.createMany({
    data: [
      { item_id: b.id, user_id: admin.id, amount: 10, reason: 'Entrada', created_at: d0 },
      { item_id: b.id, user_id: admin.id, amount: -1, reason: 'Línea 2', created_at: new Date(d0.getTime() + 3600_000) },
      { item_id: b.id, user_id: admin.id, amount: -1, reason: 'LINEA 2', created_at: new Date(d0.getTime() + 3600_000 + 180_000) },
      { item_id: b.id, user_id: admin.id, amount: -1, reason: 'Línea 2', created_at: new Date(d0.getTime() + 3 * 86400_000) },
    ],
  });
  // C: stock guardado que no cuadra (9 vs 5) y sin duplicados.
  const c = await prisma.item.create({ data: { internal_code: 'REV-C', name: 'Fusible', uom: 'PZA', stock: 9 } });
  await prisma.inventoryTransaction.create({ data: { item_id: c.id, user_id: admin.id, amount: 5, reason: 'Inicial', created_at: d0 } });

  const review = await buildInventoryReview();
  assert.deepEqual(review.stock_mismatches.map((m) => [m.code, m.stock, m.ledger, m.diff]), [
    ['REV-A', 35, 31, 4],
    ['REV-C', 9, 5, 4],
  ]);
  assert.equal(review.legacy_copies.length, 1);
  assert.equal(review.legacy_copies[0].code, 'REV-A');
  assert.equal(review.legacy_copies[0].copy.reason, 'PARA LA CAJA DE RAÚL');
  assert.equal(review.legacy_copies[0].original.origin, 'APPSHEET');
  assert.equal(review.double_captures.length, 1, 'solo la doble captura de REV-B');
  assert.equal(review.double_captures[0].code, 'REV-B');
  assert.equal(review.double_captures[0].movements.length, 2);
  console.log('  ✓ Detecta stock descuadrado, copia de import antiguo y doble captura');

  // No deja borrar un movimiento de AppSheet.
  const blocked = mockRes();
  await removeDuplicateMovements(req({ ids: [review.legacy_copies[0].original.id] }), blocked.res);
  assert.equal(blocked.out.status, 400);

  // Borra la copia vieja y la doble captura; el stock se recalcula.
  const ok = mockRes();
  await removeDuplicateMovements(
    req({ ids: [review.legacy_copies[0].copy.id, review.double_captures[0].movements[1].id] }),
    ok.res
  );
  assert.equal(ok.out.status, 200);
  assert.equal(ok.out.body.removed, 2);
  assert.equal((await prisma.item.findUnique({ where: { id: a.id } }))!.stock, 35);
  assert.equal((await prisma.item.findUnique({ where: { id: b.id } }))!.stock, 8);
  assert.equal(await prisma.auditLog.count({ where: { action: 'INVENTORY_DUPLICATES_REMOVED' } }), 1);
  console.log('  ✓ Elimina solo movimientos de la app, recalcula el stock y deja auditoría');

  // Corregir stock del resto.
  const rc = mockRes();
  await recalcInventoryStock(req({}), rc.res);
  assert.equal(rc.out.body.fixed, 1);
  assert.equal((await prisma.item.findUnique({ where: { id: c.id } }))!.stock, 5);
  const after = await buildInventoryReview();
  assert.equal(after.stock_mismatches.length + after.legacy_copies.length + after.double_captures.length, 0);
  console.log('  ✓ Corregir stock deja la revisión limpia');

  // Lista de repuestos: activos por defecto en la pantalla, aviso de descontinuados ocultos.
  await prisma.item.update({ where: { id: c.id }, data: { is_active: false } });
  const list = async (query: Record<string, string>) => {
    const r = mockRes();
    await getItems({ query } as any, r.res);
    return r.out.body;
  };
  const active = await list({ page: '1', limit: '20', q: 'fusible', status: 'active' });
  assert.equal(active.total, 0);
  assert.equal(active.hiddenDiscontinued, 1, 'avisa del descontinuado oculto');
  assert.equal((await list({ page: '1', limit: '20', q: 'fusible', status: 'discontinued' })).total, 1);
  assert.equal((await list({ page: '1', limit: '20', q: 'fusible', status: 'all' })).total, 1);
  assert.equal((await list({ page: '1', limit: '20', q: 'fusible', discontinued: '1' })).total, 1, 'parámetro anterior');
  assert.equal((await list({})).length, 3, 'sin status: todos (fichas, historial, escáner)');
  console.log('  ✓ Lista de repuestos: activos / descontinuados / todos y aviso de ocultos');

  console.log('\nTodas las comprobaciones de la revisión de inventario pasaron ✔');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
