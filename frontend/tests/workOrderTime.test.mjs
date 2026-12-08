import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
const source = readFileSync(new URL('../src/components/workOrderDetail/workOrderTime.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ES2022 } }).outputText;
const T = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

const H = 3_600_000, M = 60_000;
const NOW = Date.parse('2026-12-08T12:00:00Z');

test('etiquetas de estado e iniciales', () => {
  assert.equal(T.statusLabel('EN_PROCESO'), 'En Proceso');
  assert.equal(T.statusLabel('OTRO_ESTADO'), 'OTRO ESTADO');
  assert.equal(T.initialsOf('ana  lópez garcía'), 'AL');
  assert.equal(T.initialsOf(''), '');
});

test('tiempo trabajado: acumulado, tramo en curso y órdenes antiguas', () => {
  assert.equal(T.workedTimeLabel({ status: 'FINALIZADO', accumulated_time_ms: 90 * M }, NOW), '1h 30m');
  assert.equal(T.workedTimeLabel({ status: 'EN_PROCESO', accumulated_time_ms: 10 * M, last_resumed_at: new Date(NOW - 5 * M).toISOString() }, NOW), '15m');
  assert.equal(T.workedTimeLabel({ status: 'FINALIZADO', started_at: '2026-12-08T08:00:00Z', completed_at: '2026-12-08T10:45:00Z' }, NOW), '2h 45m');
  assert.equal(T.workedTimeLabel({ status: 'PENDIENTE' }, NOW), '0 min');
});

test('tiempo en pausa: solo si pasa de un minuto', () => {
  const base = { status: 'FINALIZADO', started_at: '2026-12-08T08:00:00Z', completed_at: '2026-12-08T11:00:00Z' };
  assert.equal(T.pausedTimeLabel({ ...base, accumulated_time_ms: 2 * H }), '1h 0m');
  assert.equal(T.pausedTimeLabel({ ...base, accumulated_time_ms: 3 * H - 30_000 }), null);
  assert.equal(T.pausedTimeLabel({ status: 'FINALIZADO', accumulated_time_ms: H }), null);
});
