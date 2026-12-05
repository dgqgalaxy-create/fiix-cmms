/**
 * Regresión v1.70.0: edición y borrado de patrones de turno.
 * Sin base de datos: mockea Prisma y verifica validaciones + llamadas.
 * El controlador ya no hace upsert: los patrones tienen vigencia
 * (historial con periodos). Asignar crea un periodo nuevo y cierra el
 * vigente el día anterior; quitar borra solo el patrón vigente.
 * Ejecutar: node --require ts-node/register/transpile-only --test tests/rosterPattern.test.cjs
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const prisma = require('../src/config/prisma').default;
require('../src/utils/socket').emitRefresh = () => {};
const { assignPattern, removePattern } = require('../src/controllers/rosterController');

const userId = '11111111-1111-1111-1111-111111111111';
const response = () => ({ code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });

function withMocks({ person = { id: userId, is_active: true }, existing = [], vigente = null } = {}) {
  const calls = { findMany: 0, updateMany: 0, create: 0, createArgs: null, updateManyArgs: null, delete: 0, deleteArgs: null };
  const originals = {
    userFindUnique: prisma.user.findUnique,
    patternFindMany: prisma.technicianPattern.findMany,
    patternUpdateMany: prisma.technicianPattern.updateMany,
    patternCreate: prisma.technicianPattern.create,
    patternFindFirst: prisma.technicianPattern.findFirst,
    patternDelete: prisma.technicianPattern.delete,
  };
  prisma.user.findUnique = async () => person;
  prisma.technicianPattern.findMany = async () => { calls.findMany += 1; return existing; };
  prisma.technicianPattern.updateMany = async (args) => { calls.updateMany += 1; calls.updateManyArgs = args; return { count: 1 }; };
  prisma.technicianPattern.create = async (args) => { calls.create += 1; calls.createArgs = args; return { id: 'p-new', ...args.data }; };
  prisma.technicianPattern.findFirst = async () => vigente;
  prisma.technicianPattern.delete = async (args) => { calls.delete += 1; calls.deleteArgs = args; return { ok: true }; };
  const restore = () => {
    prisma.user.findUnique = originals.userFindUnique;
    prisma.technicianPattern.findMany = originals.patternFindMany;
    prisma.technicianPattern.updateMany = originals.patternUpdateMany;
    prisma.technicianPattern.create = originals.patternCreate;
    prisma.technicianPattern.findFirst = originals.patternFindFirst;
    prisma.technicianPattern.delete = originals.patternDelete;
  };
  return { calls, restore };
}

test('asignar: rechaza un tipo de patrón inválido sin tocar la BD', async () => {
  const { calls, restore } = withMocks();
  try {
    const res = response();
    await assignPattern({ body: { user_id: userId, pattern_type: 'SEMANAL', start_date: '2026-10-20' } }, res);
    assert.equal(res.code, 400);
    assert.equal(calls.create, 0);
  } finally { restore(); }
});

test('asignar: crea un periodo nuevo (201) con tipo y fecha válidos, sin patrón previo', async () => {
  const { calls, restore } = withMocks();
  try {
    const res = response();
    await assignPattern({ body: { user_id: userId, pattern_type: 'MIXTO', start_date: '2026-10-20' } }, res);
    assert.equal(res.code, 201);
    assert.equal(calls.create, 1);
    assert.equal(calls.createArgs.data.user_id, userId);
    assert.equal(calls.createArgs.data.pattern_type, 'MIXTO');
    assert.ok(calls.createArgs.data.start_date instanceof Date);
    assert.equal(calls.updateMany, 0);
  } finally { restore(); }
});

test('asignar: cierra el patrón vigente el día anterior al crear el nuevo', async () => {
  const open = { id: 'p1', user_id: userId, pattern_type: 'MIXTO', start_date: new Date('2026-09-01'), end_date: null };
  const { calls, restore } = withMocks({ existing: [open] });
  try {
    const res = response();
    await assignPattern({ body: { user_id: userId, pattern_type: '4X4_FIJO', start_date: '2026-10-20' } }, res);
    assert.equal(res.code, 201);
    assert.equal(calls.updateMany, 1);
    assert.deepEqual(calls.updateManyArgs.where, { id: { in: ['p1'] } });
    assert.equal(calls.updateManyArgs.data.end_date.toISOString().slice(0, 10), '2026-10-19');
    assert.equal(calls.create, 1);
  } finally { restore(); }
});

test('asignar: 409 si ya hay un patrón que inicia en esa fecha', async () => {
  const same = { id: 'p1', user_id: userId, pattern_type: 'MIXTO', start_date: new Date('2026-10-20'), end_date: null };
  const { calls, restore } = withMocks({ existing: [same] });
  try {
    const res = response();
    await assignPattern({ body: { user_id: userId, pattern_type: '4X4_FIJO', start_date: '2026-10-20' } }, res);
    assert.equal(res.code, 409);
    assert.equal(calls.create, 0);
  } finally { restore(); }
});

test('asignar: 409 si ya hay un patrón posterior a esa fecha', async () => {
  const later = { id: 'p1', user_id: userId, pattern_type: 'MIXTO', start_date: new Date('2026-11-01'), end_date: null };
  const { calls, restore } = withMocks({ existing: [later] });
  try {
    const res = response();
    await assignPattern({ body: { user_id: userId, pattern_type: '4X4_FIJO', start_date: '2026-10-20' } }, res);
    assert.equal(res.code, 409);
    assert.equal(calls.create, 0);
  } finally { restore(); }
});

test('asignar: rechaza personal inactivo', async () => {
  const { calls, restore } = withMocks({ person: { id: userId, is_active: false } });
  try {
    const res = response();
    await assignPattern({ body: { user_id: userId, pattern_type: '4X4_FIJO', start_date: '2026-10-20' } }, res);
    assert.equal(res.code, 400);
    assert.equal(calls.create, 0);
  } finally { restore(); }
});

test('quitar: borra el patrón vigente por id', async () => {
  const { calls, restore } = withMocks({ vigente: { id: 'p1', user_id: userId } });
  try {
    const res = response();
    await removePattern({ params: { userId } }, res);
    assert.equal(res.code, 200);
    assert.equal(calls.delete, 1);
    assert.deepEqual(calls.deleteArgs.where, { id: 'p1' });
  } finally { restore(); }
});

test('quitar: 404 si la persona no tiene patrón vigente y 400 con id inválido', async () => {
  {
    const { calls, restore } = withMocks({ vigente: null });
    try {
      const res = response();
      await removePattern({ params: { userId } }, res);
      assert.equal(res.code, 404);
      assert.equal(calls.delete, 0);
    } finally { restore(); }
  }
  {
    const { calls, restore } = withMocks();
    try {
      const res = response();
      await removePattern({ params: { userId: 'no-es-uuid' } }, res);
      assert.equal(res.code, 400);
      assert.equal(calls.delete, 0);
    } finally { restore(); }
  }
});
