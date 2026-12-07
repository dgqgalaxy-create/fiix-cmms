const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  lineVariance,
  summarizeCount,
  adjustmentReason,
  formatCountFolio,
} = require('../src/utils/inventoryCountMath');

test('diferencia: contado − existencia al contar, con valor y porcentaje', () => {
  assert.deepEqual(lineVariance({ counted_qty: null, system_qty: null, unit_cost: 10 }).counted, false);
  const short = lineVariance({ counted_qty: 8, system_qty: 10, unit_cost: 50 });
  assert.equal(short.variance, -2);
  assert.equal(short.variance_value, -100);
  assert.equal(short.variance_pct, -20);
  assert.equal(short.large, true);
  const small = lineVariance({ counted_qty: 99, system_qty: 100, unit_cost: 1 });
  assert.equal(small.large, false, '1 % no es diferencia grande');
  const exact = lineVariance({ counted_qty: 2.3, system_qty: 2.3000000001, unit_cost: 1 });
  assert.equal(exact.variance, 0, 'tolera ruido de punto flotante');
  const fromZero = lineVariance({ counted_qty: 3, system_qty: 0, unit_cost: 5 });
  assert.equal(fromZero.variance_pct, null);
  assert.equal(fromZero.large, true, 'sobrante sobre existencia 0 siempre es grande');
});

test('resumen: avance, exactitud, faltantes, sobrantes y neto', () => {
  const summary = summarizeCount([
    { counted_qty: 10, system_qty: 10, unit_cost: 5 },
    { counted_qty: 8, system_qty: 10, unit_cost: 50 },
    { counted_qty: 6, system_qty: 4, unit_cost: 20 },
    { counted_qty: null, system_qty: null, unit_cost: 5 },
  ]);
  assert.equal(summary.lines, 4);
  assert.equal(summary.counted, 3);
  assert.equal(summary.pending, 1);
  assert.equal(summary.progress_pct, 75);
  assert.equal(summary.accuracy_pct, 33.3);
  assert.equal(summary.shortage_value, 100);
  assert.equal(summary.surplus_value, 40);
  assert.equal(summary.net_value, -60);
  assert.equal(summary.absolute_value, 140);
  assert.equal(summarizeCount([]).accuracy_pct, null);
});

test('folio y motivo del ajuste', () => {
  assert.equal(formatCountFolio(7), 'CF-0007');
  assert.equal(adjustmentReason('CF-0007', 10, 8), 'Ajuste por conteo físico CF-0007 (sistema 10, contado 8)');
  assert.match(adjustmentReason('CF-0007', 10, 8, ' caja dañada '), /· caja dañada$/);
});
