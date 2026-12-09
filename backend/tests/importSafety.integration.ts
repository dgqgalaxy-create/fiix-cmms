/**
 * Prueba de integración AISLADA del import seguro de movimientos de inventario.
 *
 * Verifica que reimportar `Items - Inventory.csv`:
 *  - NO borra el historial capturado en la app (antes: TRUNCATE + recargar todo);
 *  - no duplica filas ya existentes (dedupe por Inventory ID y por tupla);
 *  - reporta (fila + motivo) las filas que no se pueden importar.
 *
 * Base temporal `manvik_test_*`; NUNCA toca la base operativa.
 * Ejecutar desde backend/: bash scripts/run-import-safety-test.sh
 */
import assert from 'node:assert/strict';
import prisma from '../src/config/prisma';
import { importInventoryTransactionsFile, recalcStockFromLedger } from '../src/utils/inventoryCsvImport';
import { parseCsvDate } from '../src/utils/parseCsvDate';

async function main() {
  const dbName = process.env.DATABASE_URL ?? '';
  if (!dbName.includes('manvik_test')) {
    throw new Error(`Negado: DATABASE_URL no apunta a una base de prueba (${dbName})`);
  }

  const tech = await prisma.user.create({
    data: { name: 'Tecnico', email: `tec-imp-${Date.now()}@test.local`, password_hash: 'x', role: 'TECNICO' },
  });
  const techEmail = tech.email;
  const item = await prisma.item.create({
    data: { internal_code: 'MTTO-IMPTEST', name: 'MTTO-IMPTEST', uom: 'PZA', stock: 100 },
  });

  // Movimiento "capturado en la app" que un re-import NO debe borrar.
  const liveDate = parseCsvDate('1/1/2026 8:00:00') ?? new Date();
  await prisma.inventoryTransaction.create({
    data: {
      item_id: item.id,
      user_id: tech.id,
      amount: -1,
      reason: 'Capturado en app',
      created_at: liveDate,
    },
  });

  // Línea a línea para armar el CSV de prueba.
  const rows: string[] = [];
  rows.push('INV-1001,MTTO-IMPTEST,1/1/2026 8:30:00,-2,' + techEmail + ',Consumo OT X'); // nueva
  rows.push('INV-1001,MTTO-IMPTEST,1/1/2026 8:30:00,-2,' + techEmail + ',Consumo OT X'); // duplicada en archivo
  rows.push('INV-2001,MTTO-NOEXISTE,1/1/2026 9:00:00,-1,' + techEmail + ',Algo'); // repuesto inexistente
  rows.push(',MTTO-IMPTEST,1/1/2026 8:00:00,-1,' + techEmail + ',Capturado en app'); // tupla = movimiento de la app
  rows.push('INV-3001,MTTO-IMPTEST,1/1/2026 9:30:00,-1,ghost-import@test.local,Razon'); // usuario inexistente → auto-crear
  rows.push(',,1/1/2026 10:00:00,-1,' + techEmail + ',Roto'); // fila incompleta
  const buffer = Buffer.from(['Inventory ID,Item ID,DateTime,Amount,User ID,Reason', ...rows].join('\n'), 'utf8');

  // 0) Vista previa (dry-run): calcula lo mismo SIN escribir nada.
  const preview = await importInventoryTransactionsFile(
    { originalname: 'Items - Inventory.csv', buffer },
    { dryRun: true }
  );
  assert.equal(preview.created, 2, 'preview: creados');
  assert.equal(preview.skippedExisting, 2, 'preview: omitidos');
  assert.equal(preview.autoCreatedUsers, 1, 'preview: usuarios que se crearían');
  assert.equal(preview.ignored.length, 2, 'preview: ignorados');
  assert.equal(
    await prisma.inventoryTransaction.count(),
    1,
    'la vista previa NO debe escribir nada (solo el movimiento de la app)'
  );
  assert.equal(await prisma.user.count({ where: { email: 'ghost-import@test.local' } }), 0);
  console.log('  ✓ Vista previa: calcula sin escribir (crea 2, omite 2, ignora 2, crearía 1 usuario)');

  const details = await importInventoryTransactionsFile({ originalname: 'Items - Inventory.csv', buffer });

  console.log('Detalles del import:', JSON.stringify(details, null, 2));

  // 1) El movimiento de la app sigue existiendo y sin duplicarse.
  const liveRows = await prisma.inventoryTransaction.findMany({
    where: { item_id: item.id, user_id: tech.id, reason: 'Capturado en app' },
  });
  assert.equal(liveRows.length, 1, 'el movimiento capturado en la app debe sobrevivir una sola vez');

  // 2) El total = 1 (app) + 2 creados (INV-1001 e INV-3001).
  const total = await prisma.inventoryTransaction.count();
  assert.equal(total, 3, `total esperado 3, hay ${total}`);

  // 3) El creado con Inventory ID conserva su external_id.
  const created1001 = await prisma.inventoryTransaction.findUnique({ where: { external_id: 'INV:INV-1001' } });
  assert.ok(created1001, 'debe existir el movimiento con external_id INV:INV-1001');
  assert.equal(created1001!.amount, -2);

  // 4) Conteos del detalle.
  assert.equal(details.created, 2, 'creados');
  assert.equal(details.skippedExisting, 2, 'omitidos (duplicado en archivo + tupla de la app)');
  assert.equal(details.autoCreatedUsers, 1, 'usuario fantasma auto-creado');
  assert.equal(details.ignored.length, 2, 'ignorados');
  const reasons = details.ignored.map((i) => i.reason).join(' | ');
  assert.ok(reasons.includes('Repuesto inexistente'), `falta motivo repuesto: ${reasons}`);
  assert.ok(reasons.includes('Fila incompleta'), `falta motivo fila incompleta: ${reasons}`);

  console.log('  ✓ Import seguro: conserva historial de la app, sin duplicados y con reporte por fila');

  // 5) Reimportación tipo AppSheet (caso MTTO-0168 / MTTO-0808):
  //    - un movimiento viejo SIN Inventory ID (versión anterior) se adopta, no se duplica;
  //    - su copia duplicada (misma cantidad, fecha corrida) se elimina;
  //    - una fila editada en AppSheet se actualiza; una borrada allá se quita;
  //    - el stock queda = suma de movimientos.
  const item2 = await prisma.item.create({
    data: { internal_code: 'MTTO-SYNC', name: 'MTTO-SYNC', uom: 'PZA', stock: 204 },
  });
  const d0 = parseCsvDate('1/8/2026 8:00:00')!;
  await prisma.inventoryTransaction.createMany({
    data: [
      { item_id: item2.id, user_id: tech.id, amount: 200, reason: 'Compra', created_at: d0 },
      { item_id: item2.id, user_id: tech.id, amount: 200, reason: 'Compra', created_at: new Date(d0.getTime() + 3 * 3600_000) },
      { item_id: item2.id, user_id: tech.id, amount: 4, reason: 'Ajuste', created_at: d0, external_id: 'INV:S-2' },
      // Copia vieja con acento/mayúsculas distintos a AppSheet («MÓV» vs «Mov»): también es duplicado.
      { item_id: item2.id, user_id: tech.id, amount: -1, reason: 'MÓV ', created_at: d0 },
      { item_id: item2.id, user_id: tech.id, amount: -1, reason: 'Borrado en AppSheet', created_at: d0, external_id: 'INV:S-9' },
      ...[1, -1, 1, -1].map((amount, i) => ({
        item_id: item2.id, user_id: tech.id, amount, reason: 'Mov', created_at: d0, external_id: `INV:S-${4 + i}`,
      })),
    ],
  });
  const syncRows = [
    'INV-1001,MTTO-IMPTEST,1/1/2026 8:30:00,-2,' + techEmail + ',Consumo OT X',
    'INV-3001,MTTO-IMPTEST,1/1/2026 9:30:00,-1,ghost-import@test.local,Razon',
    'S-1,MTTO-SYNC,1/8/2026 8:00:00,200,' + techEmail + ',Compra',
    'S-2,MTTO-SYNC,1/8/2026 8:00:00,5,' + techEmail + ',Ajuste', // editada: 4 → 5
    'S-3,MTTO-SYNC,1/12/2026 8:00:00,-170,' + techEmail + ',Consumo',
    ...[1, -1, 1, -1].map((a, i) => `S-${4 + i},MTTO-SYNC,1/8/2026 8:00:00,${a},${techEmail},Mov`),
  ];
  const syncBuf = Buffer.from(['Inventory ID,Item ID,DateTime,Amount,User ID,Reason', ...syncRows].join('\n'), 'utf8');
  const sync = await importInventoryTransactionsFile({ originalname: 'Items - Inventory.csv', buffer: syncBuf });
  assert.equal(sync.adopted, 1, 'adopta el movimiento viejo sin ID');
  assert.equal(sync.duplicatesRemoved, 2, 'elimina las copias duplicadas (también con acentos distintos)');
  assert.equal(sync.updated, 1, 'actualiza la fila editada');
  assert.equal(sync.removed, 1, 'quita la fila borrada en AppSheet');
  assert.equal(sync.created, 1, 'crea la fila nueva');
  const syncTx = await prisma.inventoryTransaction.findMany({ where: { item_id: item2.id } });
  assert.equal(syncTx.length, 7);
  assert.equal(syncTx.reduce((a, t) => a + t.amount, 0), 35);

  const rc = await recalcStockFromLedger(prisma, ['MTTO-SYNC']);
  assert.equal(rc.fixed, 1);
  assert.equal((await prisma.item.findUnique({ where: { id: item2.id } }))!.stock, 35, 'stock = suma de movimientos');
  console.log('  ✓ Reimportación: adopta, quita duplicado, actualiza, elimina y corrige stock (204 → 35)');

  // 6) Archivo incompleto: NO borra movimientos ya importados.
  const partial = Buffer.from(['Inventory ID,Item ID,DateTime,Amount,User ID,Reason', syncRows[2]].join('\n'), 'utf8');
  const before = await prisma.inventoryTransaction.count();
  const p = await importInventoryTransactionsFile({ originalname: 'Items - Inventory.csv', buffer: partial });
  assert.equal(p.removed, 0);
  assert.ok(p.removalSkipped, 'avisa que el archivo parece incompleto');
  assert.equal(await prisma.inventoryTransaction.count(), before);
  console.log('  ✓ Archivo incompleto: no se borra nada');
  console.log('\nTodas las comprobaciones del import seguro pasaron ✔');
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
