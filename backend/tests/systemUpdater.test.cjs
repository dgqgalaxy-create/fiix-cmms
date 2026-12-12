const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  deriveStep,
  readUpdaterState,
  writeUpdateRequest,
  cancelPendingRequest,
  takeUnauditedResult,
  publicUpdatingInfo,
  tailLines,
} = require('../src/utils/systemUpdater');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'manvik-updater-'));
const ID = '0f8c2a52-7d0e-4c1b-9a59-1f0d8c3e4b21';
const write = (dir, name, obj) => fs.writeFileSync(path.join(dir, name), typeof obj === 'string' ? obj : JSON.stringify(obj));
const age = (dir, name, ms) => {
  const t = (Date.now() - ms) / 1000;
  fs.utimesSync(path.join(dir, name), t, t);
};

test('paso actual según las marcas de update.sh', () => {
  assert.equal(deriveStep(''), 'prepare');
  assert.equal(deriveStep('>>> [1/4] Descargando cambios'), 'download');
  assert.equal(deriveStep('>>> [1/4] x\n>>> Respaldando la base de datos'), 'backup');
  assert.equal(deriveStep('>>> [1/4] x\n>>> Respaldando\n>>> [3/4] Construyendo'), 'build');
  assert.equal(deriveStep('>>> [3/4] x\n>>> [4/4] Verificando'), 'verify');
});

test('registro: quita colores y líneas vacías, deja las últimas', () => {
  assert.deepEqual(tailLines('a\n\n\x1b[32mb\x1b[0m\n  \nc\n', 2), ['b', 'c']);
});

test('sin agente ni archivos: nada en curso', () => {
  const dir = tmp();
  const s = readUpdaterState(dir);
  assert.equal(s.agentInstalled, false);
  assert.equal(s.inProgress, false);
  assert.equal(s.pending, null);
  assert.equal(publicUpdatingInfo(dir), null);
});

test('solicitud nueva: en espera; se puede cancelar', () => {
  const dir = tmp();
  write(dir, 'agent.json', {});
  const req = writeUpdateRequest({ version: '1.140.0', from: '1.139.1', userId: 'u1', userName: 'Ana "x" <b>' }, dir);
  assert.match(req.id, /^[0-9a-f-]{36}$/);
  assert.equal(req.requested_by, 'Ana x b');
  const s = readUpdaterState(dir);
  assert.equal(s.agentInstalled, true);
  assert.equal(s.inProgress, true);
  assert.equal(s.step, 'waiting');
  assert.equal(s.pending.picked, false);
  assert.deepEqual(publicUpdatingInfo(dir), { version: '1.140.0' });
  assert.equal(cancelPendingRequest(dir), true);
  assert.equal(readUpdaterState(dir).inProgress, false);
});

test('versión inválida no se escribe', () => {
  assert.throws(() => writeUpdateRequest({ version: '1.2.3; rm -rf /', from: '1', userId: 'u', userName: 'x' }, tmp()));
});

test('solicitud que el agente no toma en 3 min: atorada, no en curso', () => {
  const dir = tmp();
  writeUpdateRequest({ version: '1.140.0', from: '1.139.1', userId: 'u', userName: 'a' }, dir);
  age(dir, 'request.json', 4 * 60 * 1000);
  const s = readUpdaterState(dir);
  assert.equal(s.pendingStale, true);
  assert.equal(s.inProgress, false);
});

test('en proceso: paso tomado del registro', () => {
  const dir = tmp();
  write(dir, 'request.processing.json', { id: ID, version: '1.140.0', from: '1.139.1', requested_by: 'Ana' });
  write(dir, 'status.json', { id: ID, state: 'running', version_from: '1.139.1', version_to: '1.140.0' });
  write(dir, 'update.log', '>>> [1/4] x\n>>> Respaldando\n>>> [3/4] Construyendo\n');
  const s = readUpdaterState(dir);
  assert.equal(s.inProgress, true);
  assert.equal(s.step, 'build');
  assert.equal(s.statusRequest.requested_by, 'Ana');
  assert.ok(s.logTail.includes('>>> [3/4] Construyendo'));
});

test('«running» sin movimiento por más de 1 h: ya no cuenta como en curso', () => {
  const dir = tmp();
  write(dir, 'status.json', { id: ID, state: 'running', version_to: '1.140.0' });
  write(dir, 'update.log', 'x');
  age(dir, 'status.json', 2 * 3600 * 1000);
  age(dir, 'update.log', 2 * 3600 * 1000);
  assert.equal(readUpdaterState(dir).inProgress, false);
});

test('resultado terminado se entrega una sola vez para la bitácora', () => {
  const dir = tmp();
  write(dir, 'last-request.json', { id: ID, version: '1.140.0', from: '1.139.1', requested_by: 'Ana', requested_by_id: 'u1' });
  write(dir, 'status.json', { id: ID, state: 'success', version_from: '1.139.1', version_to: '1.140.0', message: 'Actualizado' });
  const first = takeUnauditedResult(dir);
  assert.equal(first.status.state, 'success');
  assert.equal(first.request.requested_by_id, 'u1');
  assert.equal(takeUnauditedResult(dir), null);
});

test('estado con datos raros se ignora', () => {
  const dir = tmp();
  write(dir, 'status.json', { id: '../../etc', state: 'success' });
  assert.equal(readUpdaterState(dir).status, null);
  write(dir, 'status.json', 'no es json');
  assert.equal(readUpdaterState(dir).status, null);
});
