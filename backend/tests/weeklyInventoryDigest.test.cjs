const assert = require('node:assert/strict');
const { test, afterEach } = require('node:test');
const prisma = require('../src/config/prisma').default;
const notify = require('../src/utils/notifyUsers');
const review = require('../src/controllers/inventoryReviewController');
const purchases = require('../src/controllers/purchaseOrderController');
const perms = require('../src/utils/userPermissions');
const { runWeeklyInventoryReview, runWeeklyLowStockSummary } = require('../src/utils/weeklyInventoryDigest');

const restore = [];
const mock = (object, key, fn) => {
  const original = object[key];
  restore.push(() => { object[key] = original; });
  object[key] = fn;
};
afterEach(() => { while (restore.length) restore.pop()(); });

const MONDAY = new Date('2026-12-14T14:30:00Z');
const sent = [];
function setup({ claimed = new Set() } = {}) {
  sent.length = 0;
  mock(prisma.planningNotice, 'create', async ({ data }) => {
    if (claimed.has(data.key)) throw new Error('duplicate');
    claimed.add(data.key);
    return data;
  });
  mock(prisma.user, 'findMany', async ({ where }) =>
    where.role === 'ADMINISTRADOR' ? [{ id: 'admin' }] : [{ id: 'admin' }, { id: 'buyer' }, { id: 'tech' }]);
  mock(perms, 'getPermissionSnapshot', async (id) => ({ permissions: id === 'tech' ? {} : { MANAGE_PURCHASES: true } }));
  mock(notify, 'notifyUsers', async (ids, title, message, link) => {
    sent.push({ ids, title, message, link });
    return ids.length;
  });
  return claimed;
}

const emptyReview = { stock_mismatches: [], legacy_copies: [], double_captures: [] };

test('revisión semanal: sin hallazgos no avisa', async () => {
  setup();
  mock(review, 'buildInventoryReview', async () => emptyReview);
  assert.equal(await runWeeklyInventoryReview(MONDAY), 0);
  assert.equal(sent.length, 0);
});

test('revisión semanal: avisa al Administrador una sola vez por semana', async () => {
  const claimed = setup();
  mock(review, 'buildInventoryReview', async () => ({ ...emptyReview, stock_mismatches: [{}, {}], double_captures: [{}] }));
  assert.equal(await runWeeklyInventoryReview(MONDAY), 1);
  assert.deepEqual(sent[0].ids, ['admin']);
  assert.equal(sent[0].title, 'Revisión de inventario: 3 por revisar');
  assert.match(sent[0].message, /^Stock descuadrado: 2 · Copias de importación: 0 · Posibles dobles capturas: 1\./);
  assert.equal(sent[0].link, '/inventory/review');
  setup({ claimed });
  mock(review, 'buildInventoryReview', async () => ({ ...emptyReview, stock_mismatches: [{}] }));
  assert.equal(await runWeeklyInventoryReview(MONDAY), 0);
});

test('stock bajo: resumen con borradores, a quien gestiona compras', async () => {
  setup();
  mock(purchases, 'loadLowStockDraftPlan', async () => ({
    drafts: [{}, {}],
    skipped_no_vendor: [{}],
    skipped_already_on_po: [],
    summary: { critical: 4, drafts: 2, items_included: 3, items_skipped: 1, total: 1234.5 },
  }));
  assert.equal(await runWeeklyLowStockSummary(MONDAY), 2);
  assert.deepEqual(sent[0].ids, ['admin', 'buyer']);
  assert.equal(sent[0].title, 'Stock bajo: 4 repuesto(s) en o bajo el mínimo');
  assert.match(sent[0].message, /^Borradores de OC posibles: 2 \(3 repuesto\(s\), \$1,234\.50\) · Ya en una OC abierta: 0 · Sin proveedor: 1\./);
  assert.equal(sent[0].link, '/inventory?lowStock=1&drafts=1');
});

test('stock bajo: sin repuestos bajo el mínimo no avisa', async () => {
  setup();
  mock(purchases, 'loadLowStockDraftPlan', async () => ({
    drafts: [], skipped_no_vendor: [], skipped_already_on_po: [],
    summary: { critical: 0, drafts: 0, items_included: 0, items_skipped: 0, total: 0 },
  }));
  assert.equal(await runWeeklyLowStockSummary(MONDAY), 0);
  assert.equal(sent.length, 0);
});
