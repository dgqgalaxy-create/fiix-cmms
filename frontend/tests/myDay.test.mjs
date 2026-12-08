import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
const source = readFileSync(new URL('../src/utils/myDay.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ES2022 } }).outputText;
const { pickNextOrder, greetingFor } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

const NOW = Date.parse('2026-12-08T15:00:00Z');
const wo = (id, o = {}) => ({ id, status: 'PENDIENTE', priority: 'NORMAL', created_at: '2026-12-01T00:00:00Z', ...o });

test('la orden en proceso va primero', () => {
  assert.equal(pickNextOrder([wo('a', { priority: 'URGENTE' }), wo('b', { status: 'EN_PROCESO', priority: 'BAJO' })], NOW).id, 'b');
});
test('luego urgentes, después vencidas y por fecha límite', () => {
  const list = [
    wo('normal-sin-fecha'),
    wo('normal-vencida', { due_date: '2026-12-07T00:00:00Z' }),
    wo('normal-manana', { due_date: '2026-12-09T00:00:00Z' }),
    wo('urgente', { priority: 'URGENTE' }),
  ];
  assert.equal(pickNextOrder(list, NOW).id, 'urgente');
  assert.equal(pickNextOrder(list.slice(0, 3), NOW).id, 'normal-vencida');
  assert.equal(pickNextOrder([list[0], list[2]], NOW).id, 'normal-manana');
  assert.equal(pickNextOrder([], NOW), null);
});
test('saludo según la hora', () => {
  assert.equal(greetingFor(8), 'Buenos días');
  assert.equal(greetingFor(15), 'Buenas tardes');
  assert.equal(greetingFor(21), 'Buenas noches');
});
