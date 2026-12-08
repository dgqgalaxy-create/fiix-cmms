const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalizeMessage, topFrame, normalizePath, fingerprintOf, isClientNoise, isStaleBundle } = require('../src/utils/errorMonitor');

test('normalizeMessage quita ids, números y textos variables', () => {
  assert.equal(
    normalizeMessage('No existe la OT 1234 (id 3f2b8c1e-1111-2222-3333-444455556666) "Bomba 3"'),
    'No existe la OT <n> (id <id>) <txt>'
  );
});

test('topFrame salta node_modules y quita línea, columna y hash de Vite', () => {
  const stack = [
    'TypeError: x is undefined',
    '    at foo (/app/node_modules/express/lib/router.js:10:5)',
    '    at closeOrder (/app/dist/controllers/workOrderController.js:812:33)',
  ].join('\n');
  assert.equal(topFrame(stack), 'at closeOrder (/app/dist/controllers/workOrderController.js');
  const client = 'Error: boom\n    at Dashboard (http://planta:3000/assets/Dashboard-AbC12345.js?v=9:1:2000)';
  assert.equal(topFrame(client), 'at Dashboard (/assets/Dashboard.js');
  assert.equal(topFrame(null), '');
});

test('normalizePath reemplaza ids', () => {
  assert.equal(normalizePath('/api/work-orders/3f2b8c1e-1111-2222-3333-444455556666/close?x=1'), '/api/work-orders/:id/close');
  assert.equal(normalizePath('/api/items/42'), '/api/items/:n');
});

test('el mismo error con datos distintos tiene la misma huella; otro lugar, otra', () => {
  const base = { source: 'server', kind: 'exception', stack: 'E\n    at a (/app/x.js:1:1)' };
  const f1 = fingerprintOf({ ...base, message: 'No existe la OT 12' });
  const f2 = fingerprintOf({ ...base, message: 'No existe la OT 99', stack: 'E\n    at a (/app/x.js:7:9)' });
  const f3 = fingerprintOf({ ...base, message: 'No existe la OT 12', stack: 'E\n    at b (/app/y.js:1:1)' });
  assert.equal(f1, f2);
  assert.notEqual(f1, f3);
  const h1 = fingerprintOf({ source: 'server', kind: 'http_500', message: 'x', method: 'GET', path: '/api/a/1' });
  const h2 = fingerprintOf({ source: 'server', kind: 'http_500', message: 'x', method: 'GET', path: '/api/a/2' });
  const h3 = fingerprintOf({ source: 'server', kind: 'http_500', message: 'x', method: 'GET', path: '/api/b' });
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
});

test('ruido del navegador y archivos viejos tras actualizar', () => {
  assert.equal(isClientNoise('ResizeObserver loop limit exceeded'), true);
  assert.equal(isClientNoise('Script error.'), true);
  assert.equal(isClientNoise("TypeError: Cannot read properties of undefined (reading 'map')"), false);
  assert.equal(isStaleBundle('TypeError: Failed to fetch dynamically imported module: /assets/X.js'), true);
});
