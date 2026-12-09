const assert = require('node:assert/strict');
const { test } = require('node:test');
const { buildLowStockDraftPlan, draftQuantity } = require('../src/utils/lowStockDraftPlan');

const item = (over) => ({
  id: over.id,
  internal_code: over.id.toUpperCase(),
  name: `Repuesto ${over.id}`,
  uom: 'PIEZAS',
  stock: 0,
  minimum_inventory: 5,
  purchase_cost: 10,
  qty_mode: 'INTEGER',
  vendor_id: null,
  vendor: null,
  ...over,
});
const V1 = { id: 'v1', name: 'Zeta Refacciones' };
const V2 = { id: 'v2', name: 'Acme' };

test('cantidad: lo que falta para el mínimo, al menos 1, entera si aplica', () => {
  assert.equal(draftQuantity({ stock: 2, minimum_inventory: 5, qty_mode: 'INTEGER' }), 3);
  assert.equal(draftQuantity({ stock: 5, minimum_inventory: 5, qty_mode: 'INTEGER' }), 1);
  assert.equal(draftQuantity({ stock: 1.5, minimum_inventory: 4, qty_mode: 'INTEGER' }), 3);
  assert.equal(draftQuantity({ stock: 1.5, minimum_inventory: 4, qty_mode: 'DECIMAL' }), 2.5);
});

test('agrupa por proveedor, ordena por nombre y separa omitidos', () => {
  const plan = buildLowStockDraftPlan(
    [
      item({ id: 'a', vendor_id: 'v1', vendor: V1, stock: 1 }),
      item({ id: 'b', vendor_id: 'v2', vendor: V2, stock: 3, purchase_cost: 2.5 }),
      item({ id: 'c', vendor_id: 'v1', vendor: V1, stock: 0, minimum_inventory: 2, purchase_cost: null }),
      item({ id: 'd' }), // sin proveedor
      item({ id: 'e', vendor_id: 'v2', vendor: V2 }), // ya en OC
      item({ id: 'f', vendor_id: 'v2', vendor: V2, stock: 9 }), // no está bajo mínimo
    ],
    new Map([['e', [12, 7]]])
  );
  assert.deepEqual(plan.drafts.map((d) => d.vendor.name), ['Acme', 'Zeta Refacciones']);
  const [acme, zeta] = plan.drafts;
  assert.deepEqual(acme.lines.map((l) => [l.internal_code, l.quantity, l.line_total]), [['B', 2, 5]]);
  assert.deepEqual(zeta.lines.map((l) => [l.internal_code, l.quantity, l.unit_cost, l.line_total]), [
    ['A', 4, 10, 40],
    ['C', 2, 0, 0],
  ]);
  assert.equal(zeta.total, 40);
  assert.deepEqual(plan.skipped_no_vendor.map((i) => i.internal_code), ['D']);
  assert.deepEqual(plan.skipped_already_on_po.map((i) => [i.internal_code, i.open_po_folios]), [['E', [7, 12]]]);
  assert.deepEqual(plan.summary, { critical: 5, drafts: 2, items_included: 3, items_skipped: 2, total: 45 });
});
