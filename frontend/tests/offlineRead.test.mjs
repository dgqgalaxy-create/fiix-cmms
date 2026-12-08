import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
const source = readFileSync(new URL('../src/utils/offlineReadPolicy.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ES2022 } }).outputText;
const P = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

const B = 'http://planta:3000/api';
const NOW = Date.parse('2026-12-08T15:00:00Z');

test('apiPath quita origen, /api, consulta y barra final', () => {
  assert.equal(P.apiPath(`${B}/work-orders/abc?x=1`), '/work-orders/abc');
  assert.equal(P.apiPath('/api/zones/'), '/zones');
  assert.equal(P.apiPath('https://x.ts.net/api'), '/');
});

test('solo se guardan las lecturas de campo', () => {
  for (const ok of ['/work-orders', '/work-orders/123', '/work-orders/mine-open-count', '/assets', '/assets/9', '/inventory/items', '/zones'])
    assert.equal(P.isCacheableRead(`${B}${ok}?page=1`), true, ok);
  for (const no of ['/work-orders/summary', '/work-orders/line-stoppage', '/work-orders/requesters', '/assets/line-costs/x', '/users', '/security/login-events', '/system/errors', '/work-orders/1/comments', '/auth/me'])
    assert.equal(P.isCacheableRead(`${B}${no}`), false, no);
});

test('la llave separa usuarios y no depende del orden de los parámetros', () => {
  const a = P.readCacheKey('u1', `${B}/work-orders?tab=mine&sort=newest&page=1&limit=20`);
  const b = P.readCacheKey('u1', `${B}/work-orders?limit=20&page=1&sort=newest&tab=mine&q=`);
  assert.equal(a, b);
  assert.notEqual(a, P.readCacheKey('u2', `${B}/work-orders?tab=mine&sort=newest&page=1&limit=20`));
  assert.notEqual(a, P.readCacheKey('u1', `${B}/work-orders?tab=history&sort=newest&page=1&limit=20`));
  assert.equal(P.readCacheKey('u1', `${B}/zones?_=123`), 'u1|/zones');
});

test('vigencia de 7 días y sin fechas del futuro', () => {
  assert.equal(P.isFreshRead(NOW - 6 * 864e5, NOW), true);
  assert.equal(P.isFreshRead(NOW - 8 * 864e5, NOW), false);
  assert.equal(P.isFreshRead(NOW + 864e5, NOW), false);
  assert.equal(P.isFreshRead(NaN, NOW), false);
});

test('keysToEvict quita vencidas y deja a cada usuario con el máximo, las más nuevas', () => {
  const e = [
    { key: 'old', userId: 'u1', savedAt: NOW - 10 * 864e5 },
    { key: 'u1-a', userId: 'u1', savedAt: NOW - 3000 },
    { key: 'u1-b', userId: 'u1', savedAt: NOW - 2000 },
    { key: 'u1-c', userId: 'u1', savedAt: NOW - 1000 },
    { key: 'u2-a', userId: 'u2', savedAt: NOW - 5000 },
  ];
  assert.deepEqual(P.keysToEvict(e, 2, NOW).sort(), ['old', 'u1-a']);
});

test('describeAge', () => {
  assert.equal(P.describeAge(NOW - 20_000, NOW), 'hace un momento');
  assert.equal(P.describeAge(NOW - 5 * 60_000, NOW), 'hace 5 min');
  assert.equal(P.describeAge(NOW - 3 * 3600_000, NOW), 'hace 3 h');
  assert.equal(P.describeAge(NOW - 24 * 3600_000, NOW), 'hace 1 día');
  assert.equal(P.describeAge(NOW - 50 * 3600_000, NOW), 'hace 2 días');
});

const src2 = readFileSync(new URL('../src/utils/offlineDescribe.ts', import.meta.url), 'utf8')
  .replace("import { apiPath } from './offlineReadPolicy';", '');
const compiled2 = ts.transpileModule(src2, { compilerOptions: { module: ts.ModuleKind.ES2022 } }).outputText;
const D = await import(`data:text/javascript;base64,${Buffer.from(`const apiPath = ${P.apiPath.toString()};\n${compiled2}`).toString('base64')}`);

test('describeQueuedChange: cambios de orden en palabras', () => {
  const u = `${B}/work-orders/abc`;
  assert.deepEqual(D.describeQueuedChange('PATCH', u, { status: 'EN_ESPERA' }), { section: 'Orden de trabajo', action: 'Cambiar estado a En espera', workOrderId: 'abc', conflict: false });
  assert.equal(D.describeQueuedChange('PATCH', u, { fields: { status: 'FINALIZADO' }, files: [{}] }).action, 'Cambiar estado a Finalizada (con fotos)');
  assert.equal(D.describeQueuedChange('POST', `${u}/join`, null).action, 'Unirse a la orden');
  assert.equal(D.describeQueuedChange('PATCH', u, { notes: 'x' }).action, 'Actualizar datos de la orden');
  assert.equal(D.describeQueuedChange('PATCH', u, {}, 'conflicto (409): otro usuario…').conflict, true);
  const c = D.describeQueuedChange('POST', `${B}/checklists/5/entries`, {});
  assert.equal(c.section, 'Checklist');
  assert.equal(c.workOrderId, null);
});
