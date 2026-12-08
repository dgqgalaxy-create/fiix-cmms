const assert = require('node:assert/strict');
const { test } = require('node:test');
const express = require('express');
const { guardUuidParams, isUuid, UUID_PARAM_NAMES } = require('../src/middlewares/uuidParams');

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

test('isUuid', () => {
  assert.equal(isUuid(ID), true);
  assert.equal(isUuid(ID.toUpperCase()), true);
  for (const v of ['abc', '123', '', `${ID}x`, 'undefined', null, undefined, 5]) assert.equal(isUuid(v), false, String(v));
});

test('los parámetros de nombre libre (folio, entity, file) no se validan', () => {
  for (const n of ['folio', 'entity', 'file', 'kind', 'role', 'line']) assert.equal(UUID_PARAM_NAMES.includes(n), false, n);
});

test('id mal formado: salta la ruta; las rutas fijas posteriores siguen funcionando', async () => {
  const app = express();
  const r = express.Router();
  guardUuidParams(r);
  r.get('/:id', (req, res) => res.json({ by: 'id', id: req.params.id }));
  r.get('/summary', (_req, res) => res.json({ by: 'summary' }));
  r.delete('/:id/costs/:costId', (req, res) => res.json({ by: 'cost' }));
  app.use('/api/x', r);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Recurso no encontrado' }));
  const srv = await new Promise((ok) => { const s = app.listen(0, () => ok(s)); });
  const base = `http://127.0.0.1:${srv.address().port}/api/x`;
  try {
    const get = async (p, m = 'GET') => { const r2 = await fetch(base + p, { method: m }); return [r2.status, await r2.json()]; };
    assert.deepEqual(await get(`/${ID}`), [200, { by: 'id', id: ID }]);
    assert.deepEqual(await get('/summary'), [200, { by: 'summary' }]);
    assert.deepEqual(await get('/abc'), [404, { error: 'Recurso no encontrado' }]);
    assert.deepEqual(await get(`/${ID}/costs/nope`, 'DELETE'), [404, { error: 'Recurso no encontrado' }]);
    assert.deepEqual(await get(`/${ID}/costs/${ID}`, 'DELETE'), [200, { by: 'cost' }]);
  } finally {
    srv.close();
  }
});
