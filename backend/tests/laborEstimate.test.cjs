const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  parseEstimatedHours,
  realHours,
  remainingHours,
  efficiencyPct,
  classifyPlanSizing,
  commitmentLevel,
} = require('../src/utils/laborEstimate');

test('valida horas estimadas', () => {
  assert.deepEqual(parseEstimatedHours(''), { ok: true, value: null });
  assert.deepEqual(parseEstimatedHours(null), { ok: true, value: null });
  assert.deepEqual(parseEstimatedHours('1,5'), { ok: true, value: 1.5 });
  assert.deepEqual(parseEstimatedHours(2), { ok: true, value: 2 });
  assert.equal(parseEstimatedHours('0').ok, false);
  assert.equal(parseEstimatedHours('-1').ok, false);
  assert.equal(parseEstimatedHours('abc').ok, false);
  assert.equal(parseEstimatedHours('0.05').ok, false);
  assert.equal(parseEstimatedHours('1001').ok, false);
});

test('horas reales incluyen el tramo en curso', () => {
  const now = new Date('2026-12-07T12:00:00Z');
  assert.equal(realHours({ status: 'FINALIZADO', accumulated_time_ms: 5_400_000n }, now), 1.5);
  assert.equal(
    realHours({ status: 'EN_PROCESO', accumulated_time_ms: 3_600_000, last_resumed_at: new Date('2026-12-07T11:30:00Z') }, now),
    1.5
  );
  assert.equal(realHours({ status: 'EN_ESPERA', accumulated_time_ms: 0, last_resumed_at: new Date('2026-12-07T11:00:00Z') }, now), 0);
  assert.equal(remainingHours(2, 0.5), 1.5);
  assert.equal(remainingHours(2, 3), 0);
  assert.equal(remainingHours(null, 3), null);
});

test('eficiencia estimado ÷ real', () => {
  assert.equal(efficiencyPct(4, 5), 80);
  assert.equal(efficiencyPct(3, 2), 150);
  assert.equal(efficiencyPct(0, 2), null);
  assert.equal(efficiencyPct(2, 0), null);
});

test('tamaño del preventivo con mediana', () => {
  assert.equal(classifyPlanSizing(null, [1, 2]).sizing, 'SIN_ESTIMACION');
  assert.equal(classifyPlanSizing(null, [1, 2, 2]).suggested_hours, 2);
  assert.equal(classifyPlanSizing(2, [2, 2]).sizing, 'SIN_DATOS');
  const under = classifyPlanSizing(2, [3, 3.2, 2.9, 20]);
  assert.equal(under.sizing, 'SUBESTIMADO');
  assert.equal(under.samples, 4);
  assert.equal(under.suggested_hours, 3);
  assert.equal(classifyPlanSizing(4, [2, 2.1, 1.9]).sizing, 'SOBRESTIMADO');
  const ok = classifyPlanSizing(2, [1.8, 2.2, 2.4]);
  assert.equal(ok.sizing, 'ADECUADO');
  assert.equal(ok.suggested_hours, null);
  // OT sin tiempo registrado no cuentan como muestra.
  assert.equal(classifyPlanSizing(2, [0, 0, 2, 2]).sizing, 'SIN_DATOS');
});

test('nivel de carga comprometida', () => {
  assert.deepEqual(commitmentLevel(0, 0), { pct: null, level: 'sin_horario' });
  assert.deepEqual(commitmentLevel(5, 0), { pct: null, level: 'sobrecargado' });
  assert.deepEqual(commitmentLevel(10, 100), { pct: 10, level: 'libre' });
  assert.deepEqual(commitmentLevel(50, 100), { pct: 50, level: 'normal' });
  assert.deepEqual(commitmentLevel(90, 100), { pct: 90, level: 'lleno' });
  assert.deepEqual(commitmentLevel(130, 100), { pct: 130, level: 'sobrecargado' });
});
