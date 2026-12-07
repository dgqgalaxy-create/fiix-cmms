import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
const source = readFileSync(new URL('../src/utils/laborHours.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ES2022 } }).outputText;
const { efficiencyPct, estimateTone, formatHours, workOrderRealHours } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
);

test('formatHours', () => {
  assert.equal(formatHours(1.5), '1 h 30 min');
  assert.equal(formatHours(0.25), '15 min');
  assert.equal(formatHours(2), '2 h');
  assert.equal(formatHours(null), '—');
});

test('horas reales con tramo en curso', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  assert.equal(workOrderRealHours({ status: 'FINALIZADO', accumulated_time_ms: 3_600_000 }, now), 1);
  assert.equal(
    workOrderRealHours({ status: 'EN_PROCESO', accumulated_time_ms: 1_800_000, last_resumed_at: '2026-12-07T11:30:00Z' }, now),
    1
  );
  assert.equal(workOrderRealHours({ status: 'EN_ESPERA', accumulated_time_ms: 0, last_resumed_at: '2026-12-07T11:30:00Z' }, now), 0);
});

test('tono y eficiencia', () => {
  assert.equal(estimateTone(2, 1.5), 'ok');
  assert.equal(estimateTone(2, 2.4), 'warn');
  assert.equal(estimateTone(2, 3), 'over');
  assert.equal(estimateTone(null, 3), 'none');
  assert.equal(efficiencyPct(2, 2.5), 80);
  assert.equal(efficiencyPct(2, 0), null);
});
