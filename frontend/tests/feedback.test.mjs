import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';

const load = async (file) => {
  const source = readFileSync(new URL(`../src/utils/${file}`, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ES2022 } }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
};
const fb = await load('feedback.ts');
const store = await load('sessionStore.ts');

test('guessTone clasifica los mensajes de los alert() migrados', () => {
  assert.equal(fb.guessTone('No se pudo guardar el activo.'), 'error');
  assert.equal(fb.guessTone('Debes seleccionar un técnico.'), 'warning');
  assert.equal(fb.guessTone('Activo guardado correctamente.'), 'success');
  assert.equal(fb.guessTone('Hay 3 órdenes en la lista.'), 'info');
});

test('notify agrega, no duplica, limita a 4 y se puede cerrar', () => {
  fb._resetFeedback();
  fb.notify('Uno', 'info');
  fb.notify('Uno', 'info');
  assert.equal(fb.getToasts().length, 1, 'el mismo aviso no se apila');
  for (const t of ['Dos', 'Tres', 'Cuatro', 'Cinco']) fb.notify(t, 'info');
  assert.deepEqual(fb.getToasts().map((t) => t.message), ['Dos', 'Tres', 'Cuatro', 'Cinco']);
  fb.dismissToast(fb.getToasts()[0].id);
  assert.equal(fb.getToasts().length, 3);
  fb.notify('   ');
  assert.equal(fb.getToasts().length, 3, 'un texto vacío no muestra nada');
});

test('los errores duran más que los avisos normales', () => {
  assert.ok(fb.toastDuration('Hola', 'error') > fb.toastDuration('Hola', 'info'));
  assert.ok(fb.toastDuration('x'.repeat(1000), 'info') <= 9000);
});

test('confirmAction resuelve con la respuesta y detecta acciones peligrosas', async () => {
  fb._resetFeedback();
  const p1 = fb.confirmAction('¿Eliminar el activo?');
  const req = fb.getConfirms()[0];
  assert.equal(req.tone, 'danger');
  assert.equal(req.confirmLabel, 'Sí, continuar');
  req.resolve(true);
  assert.equal(await p1, true);
  assert.equal(fb.getConfirms().length, 0);
  const p2 = fb.confirmAction({ message: '¿Enviar la orden?', confirmLabel: 'Enviar' });
  assert.equal(fb.getConfirms()[0].tone, 'default');
  fb.getConfirms()[0].resolve(false);
  assert.equal(await p2, false);
});

test('sessionStore guarda solo datos no sensibles y migra el token antiguo', () => {
  const mem = new Map();
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
  assert.equal(store.hasSession(), false);
  store.writeCachedUser({ userId: 'u1', role: 'TECNICO', name: 'Ana', token: 'NO-DEBE-GUARDARSE' });
  assert.deepEqual(JSON.parse(mem.get('gtz_user')), { userId: 'u1', role: 'TECNICO', name: 'Ana' });
  assert.equal(store.currentUserId(), 'u1');
  mem.set('token', 'viejo');
  assert.equal(store.readLegacyToken(), 'viejo');
  store.clearCachedSession();
  assert.equal(store.hasSession(), false);
  assert.equal(mem.size, 0);
  mem.set('gtz_user', '{roto');
  assert.equal(store.readCachedUser(), null, 'datos dañados no rompen la app');
});
