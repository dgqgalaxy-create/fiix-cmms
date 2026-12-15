const assert = require('node:assert/strict');
const { test } = require('node:test');
const { isAllowedOrigin } = require('../src/utils/corsOrigins');
const { sanitizePurchaseLink } = require('../src/controllers/settingsController');

test('CORS: nombres de la red local sin dominio fijo de la planta', () => {
  assert.ok(isAllowedOrigin('http://planta-cmms:8080'));
  assert.ok(isAllowedOrigin('http://servidor'));
  assert.ok(isAllowedOrigin('https://equipo.tail1234.ts.net'));
  assert.ok(isAllowedOrigin('http://192.168.1.20:3000'));
  assert.ok(!isAllowedOrigin('https://evil.example.com'));
  assert.ok(!isAllowedOrigin('http://cmms.com'));
});

test('enlace de compras: valida URL y texto', () => {
  assert.deepEqual(sanitizePurchaseLink('', 'Algo'), { url: null, label: null });
  assert.deepEqual(sanitizePurchaseLink(' https://erp.ejemplo.com/compras ', '  Abrir   ERP '), { url: 'https://erp.ejemplo.com/compras', label: 'Abrir ERP' });
  assert.deepEqual(sanitizePurchaseLink('http://erp', ''), { url: 'http://erp', label: null });
  assert.ok('error' in sanitizePurchaseLink('javascript:alert(1)', ''));
  assert.ok('error' in sanitizePurchaseLink('erp.ejemplo.com', ''));
  assert.ok('error' in sanitizePurchaseLink('https://erp.ejemplo.com', 'x'.repeat(41)));
});
