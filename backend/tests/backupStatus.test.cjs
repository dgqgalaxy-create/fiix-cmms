const assert = require('node:assert/strict');
const { test } = require('node:test');
const { evaluateBackupHealth, judgeRestoredCounts, formatAge } = require('../src/utils/backupStatus');

const NOW = Date.parse('2026-12-07T12:00:00Z');
const hoursAgo = (h) => new Date(NOW - h * 3_600_000).toISOString();
const okBackup = (h) => ({ at: hoursAgo(h), success: true, message: 'ok', db_file: 'manvik_x.sql.gz', db_bytes: 10, total_bytes: 20, duration_sec: 3, trigger: 'cron' });
const okVerify = (h) => ({ at: hoursAgo(h), success: true, file: 'manvik_x.sql.gz', backup_at: null, message: 'ok', restored: null, live: null, duration_sec: 5 });
const okMirror = (h, sameDisk = false) => ({ at: hoursAgo(h), success: true, dir: '/nas', copied: ['a'], message: 'ok', same_disk: sameDisk });

test('todo al día con copia espejo y prueba reciente → ok', () => {
  const b = okBackup(10);
  const h = evaluateBackupHealth({ last_backup: b, last_success_backup: b, last_mirror: okMirror(10), last_success_verify: okVerify(48), last_verify: okVerify(48) }, true, NOW);
  assert.equal(h.level, 'ok');
  assert.deepEqual(h.issues, []);
  assert.equal(h.headline, 'Último respaldo hace 10 h');
});

test('sin registros → desconocido con explicación', () => {
  const h = evaluateBackupHealth({}, true, NOW);
  assert.equal(h.level, 'warn'); // sin espejo hecho y sin prueba → aviso
  assert.ok(h.issues.some((i) => i.includes('Aún no hay registro')));
});

test('respaldo atrasado: aviso a las 30 h y error a las 50 h', () => {
  const base = { last_mirror: okMirror(1), last_success_verify: okVerify(24) };
  assert.equal(evaluateBackupHealth({ ...base, last_success_backup: okBackup(31) }, true, NOW).level, 'warn');
  assert.equal(evaluateBackupHealth({ ...base, last_success_backup: okBackup(51) }, true, NOW).level, 'error');
});

test('último intento fallido: aviso si hay uno bueno reciente, error si no', () => {
  const failed = { ...okBackup(1), success: false, message: 'pg_dump falló' };
  const base = { last_mirror: okMirror(1), last_success_verify: okVerify(24), last_backup: failed };
  assert.equal(evaluateBackupHealth({ ...base, last_success_backup: okBackup(20) }, true, NOW).level, 'warn');
  const h = evaluateBackupHealth({ ...base, last_success_backup: okBackup(60) }, true, NOW);
  assert.equal(h.level, 'error');
  assert.ok(h.issues.some((i) => i.includes('pg_dump falló')));
});

test('sin copia fuera del servidor o en el mismo disco → aviso', () => {
  const b = okBackup(2);
  const base = { last_success_backup: b, last_success_verify: okVerify(24) };
  const noMirror = evaluateBackupHealth(base, false, NOW);
  assert.equal(noMirror.level, 'warn');
  assert.ok(noMirror.issues[0].includes('otro disco'));
  const sameDisk = evaluateBackupHealth({ ...base, last_mirror: okMirror(2, true) }, true, NOW);
  assert.ok(sameDisk.issues.some((i) => i.includes('mismo disco')));
});

test('prueba de restauración: vieja o fallida', () => {
  const base = { last_success_backup: okBackup(2), last_mirror: okMirror(2) };
  assert.equal(evaluateBackupHealth({ ...base, last_success_verify: okVerify(24 * 9) }, true, NOW).level, 'warn');
  assert.equal(evaluateBackupHealth({ ...base, last_success_verify: okVerify(24 * 16) }, true, NOW).level, 'error');
  const failed = { ...okVerify(1), success: false, message: 'sin usuarios' };
  assert.equal(evaluateBackupHealth({ ...base, last_success_verify: okVerify(48), last_verify: failed }, true, NOW).level, 'error');
});

test('juicio de la base restaurada', () => {
  const live = { tables: 80, users: 12, workOrders: 900, items: 300 };
  assert.equal(judgeRestoredCounts({ tables: 80, users: 12, workOrders: 890, items: 300 }, live).ok, true);
  assert.equal(judgeRestoredCounts({ tables: 0, users: 0, workOrders: 0, items: 0 }, live).ok, false);
  assert.equal(judgeRestoredCounts({ tables: 80, users: 0, workOrders: 890, items: 300 }, live).ok, false);
  assert.equal(judgeRestoredCounts({ tables: 80, users: 12, workOrders: 100, items: 300 }, live).ok, false);
  assert.equal(judgeRestoredCounts({ tables: 70, users: 12, workOrders: 890, items: 300 }, live).ok, false);
  const newer = judgeRestoredCounts({ tables: 78, users: 12, workOrders: 890, items: 300 }, live);
  assert.equal(newer.ok, true);
  assert.ok(newer.message.includes('2 tabla(s) nuevas'));
  assert.equal(judgeRestoredCounts({ tables: 5, users: 1, workOrders: 0, items: 0 }, null).ok, true);
});

test('edad legible', () => {
  assert.equal(formatAge(0.2), '12 min');
  assert.equal(formatAge(5.4), '5 h');
  assert.equal(formatAge(72), '3 días');
});

test('umbrales siguen la frecuencia configurada', () => {
  const { backupAgeThresholds } = require('../src/utils/backupStatus');
  assert.deepEqual(backupAgeThresholds(24), { warn: 30, error: 50 });
  assert.deepEqual(backupAgeThresholds(6), { warn: 12, error: 14 });
  const base = { last_mirror: okMirror(1), last_success_verify: okVerify(24) };
  const every6 = { expected_gap_hours: 6, label: 'cada 6 h (desde las 00:15)' };
  assert.equal(evaluateBackupHealth({ ...base, last_success_backup: okBackup(13) }, true, NOW, every6).level, 'warn');
  const weekly = { expected_gap_hours: 168, label: 'domingo a las 02:15' };
  const h = evaluateBackupHealth({ ...base, last_success_backup: okBackup(100) }, true, NOW, weekly);
  assert.equal(h.level, 'ok');
  assert.equal(h.schedule_label, 'domingo a las 02:15');
});
