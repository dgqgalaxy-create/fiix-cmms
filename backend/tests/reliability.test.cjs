const assert = require('node:assert/strict');
const { test } = require('node:test');
const { HOURS_PER_DAY, mtbfHours, availabilityPct } = require('../src/utils/reliability');

test('MTBF y disponibilidad usan la misma formula en KPIs y Estadistica', () => {
  assert.equal(HOURS_PER_DAY, 24);
  // 10 dias, 1 zona, 4 fallas => 60 h entre fallas
  const mtbf = mtbfHours(10 * HOURS_PER_DAY, 4);
  assert.equal(mtbf, 60);
  // 60 / (60 + 2) * 100
  assert.ok(Math.abs(availabilityPct(mtbf, 2) - (60 / 62) * 100) < 1e-9);
});

test('sin fallas no hay MTBF ni disponibilidad', () => {
  assert.equal(mtbfHours(240, 0), null);
  assert.equal(availabilityPct(null, 2), null);
  // fallas sin reparaciones cerradas: MTTR vacío cuenta como 0, igual que antes en KPIs
  assert.equal(availabilityPct(60, null), 100);
});
