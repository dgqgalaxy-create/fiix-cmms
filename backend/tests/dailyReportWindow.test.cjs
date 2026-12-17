const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  addDaysToKey,
  isDateKey,
  normalizeCutoffHour,
  dailyReportWindow,
  latestReportDate,
  shiftOf,
  overlapMinutes,
  shiftLabel,
} = require('../src/utils/dailyReportWindow');

// Ciudad de México: UTC-6 sin horario de verano.
test('periodo de 7:00 de ayer a 7:00 de hoy, en hora de planta', () => {
  const w = dailyReportWindow('2026-12-17', 7);
  assert.equal(w.start.toISOString(), '2026-12-16T13:00:00.000Z');
  assert.equal(w.mid.toISOString(), '2026-12-17T01:00:00.000Z');
  assert.equal(w.end.toISOString(), '2026-12-17T13:00:00.000Z');
});

test('cambio de mes y de año', () => {
  assert.equal(addDaysToKey('2027-01-01', -1), '2026-12-31');
  assert.equal(addDaysToKey('2026-02-28', 1), '2026-03-01');
  const w = dailyReportWindow('2027-01-01', 7);
  assert.equal(w.start.toISOString(), '2026-12-31T13:00:00.000Z');
});

test('corte vespertino: el turno de noche termina al día siguiente', () => {
  const w = dailyReportWindow('2026-12-17', 14);
  assert.equal(w.start.toISOString(), '2026-12-16T20:00:00.000Z');
  assert.equal(w.mid.toISOString(), '2026-12-17T08:00:00.000Z'); // 2:00 del 17
  assert.equal(w.end.toISOString(), '2026-12-17T20:00:00.000Z');
});

test('hora de corte inválida usa las 7:00', () => {
  assert.equal(normalizeCutoffHour(undefined), 7);
  assert.equal(normalizeCutoffHour(24), 7);
  assert.equal(normalizeCutoffHour('6'), 6);
  assert.equal(normalizeCutoffHour(0), 0);
});

test('fechas válidas', () => {
  assert.ok(isDateKey('2026-12-17'));
  assert.ok(!isDateKey('2026-02-30'));
  assert.ok(!isDateKey('17/12/2026'));
});

test('informe más reciente según la hora de corte', () => {
  // 6:59 del 17 en planta → todavía es el informe del 16.
  assert.equal(latestReportDate(new Date('2026-12-17T12:59:00Z'), 7), '2026-12-16');
  // 7:00 del 17 → el informe del 17 ya cerró.
  assert.equal(latestReportDate(new Date('2026-12-17T13:00:00Z'), 7), '2026-12-17');
});

test('turno de cada instante', () => {
  const w = dailyReportWindow('2026-12-17', 7);
  assert.equal(shiftOf(w, new Date('2026-12-16T13:00:00Z')), 'DIA');
  assert.equal(shiftOf(w, new Date('2026-12-17T00:59:00Z')), 'DIA');
  assert.equal(shiftOf(w, new Date('2026-12-17T01:00:00Z')), 'NOCHE');
  assert.equal(shiftOf(w, new Date('2026-12-17T13:00:00Z')), null);
  assert.equal(shiftOf(w, null), null);
});

test('minutos de paro dentro del periodo', () => {
  const start = new Date('2026-12-16T13:00:00Z');
  const end = new Date('2026-12-17T13:00:00Z');
  const now = new Date('2026-12-18T00:00:00Z');
  // Paro que empezó antes del periodo y terminó a las 8:00 → 60 min.
  assert.equal(overlapMinutes(new Date('2026-12-16T10:00:00Z'), new Date('2026-12-16T14:00:00Z'), start, end, now), 60);
  // Paro sin terminar → hasta el fin del periodo.
  assert.equal(overlapMinutes(new Date('2026-12-17T12:00:00Z'), null, start, end, now), 60);
  // Fuera del periodo.
  assert.equal(overlapMinutes(new Date('2026-12-15T10:00:00Z'), new Date('2026-12-15T11:00:00Z'), start, end, now), 0);
});

test('etiquetas de turno', () => {
  assert.equal(shiftLabel(7, 'DIA'), '7:00–19:00');
  assert.equal(shiftLabel(7, 'NOCHE'), '19:00–7:00');
});
