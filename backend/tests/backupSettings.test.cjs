const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../src/utils/backupSettings');
const D = require('../src/utils/backupDrives');

const base = S.defaultBackupSettings({});

test('valores por omisión: diario 02:15, 7 días, sin copia', () => {
  assert.equal(S.scheduleToCron(base.schedule), '15 2 * * *');
  assert.equal(base.primary.keep_days, 7);
  assert.equal(base.mirror.enabled, false);
  const withEnv = S.defaultBackupSettings({ BACKUP_MIRROR_DIR: '/nas/gtz', BACKUP_MIRROR_KEEP_DAYS: '45' });
  assert.equal(withEnv.mirror.enabled, true);
  assert.equal(withEnv.mirror.dir, '/nas/gtz');
  assert.equal(withEnv.mirror.keep_days, 45);
});

test('cron por frecuencia', () => {
  assert.equal(S.scheduleToCron({ mode: 'hours', time: '02:15', every_hours: 6, weekdays: [] }), '15 2,8,14,20 * * *');
  assert.equal(S.scheduleToCron({ mode: 'hours', time: '00:30', every_hours: 12, weekdays: [] }), '30 0,12 * * *');
  assert.equal(S.scheduleToCron({ mode: 'weekly', time: '23:05', every_hours: 6, weekdays: [1, 4] }), '5 23 * * 1,4');
});

test('intervalo esperado y descripción', () => {
  assert.equal(S.expectedGapHours({ mode: 'daily', time: '02:15', every_hours: 6, weekdays: [] }), 24);
  assert.equal(S.expectedGapHours({ mode: 'hours', time: '02:15', every_hours: 4, weekdays: [] }), 4);
  assert.equal(S.expectedGapHours({ mode: 'weekly', time: '02:15', every_hours: 4, weekdays: [1, 4] }), 96);
  assert.equal(S.expectedGapHours({ mode: 'weekly', time: '02:15', every_hours: 4, weekdays: [0] }), 168);
  assert.equal(S.describeSchedule({ mode: 'weekly', time: '02:15', every_hours: 4, weekdays: [4, 1] }), 'lunes y jueves a las 02:15');
  assert.equal(S.describeSchedule(base.schedule), 'diario a las 02:15');
  assert.equal(S.backupsKept({ mode: 'hours', time: '02:15', every_hours: 6, weekdays: [] }, 7), 28);
});

test('validación: hora, horas permitidas, días, rutas y retención', () => {
  assert.throws(() => S.normalizeBackupSettings({ schedule: { time: '25:00' } }, base), S.BackupSettingsError);
  assert.throws(() => S.normalizeBackupSettings({ schedule: { mode: 'hours', every_hours: 5 } }, base), /admite/);
  assert.throws(() => S.normalizeBackupSettings({ schedule: { mode: 'weekly', weekdays: [] } }, base), /al menos un día/);
  assert.throws(() => S.normalizeBackupSettings({ primary: { dir: 'relativa/x' } }, base), /ruta completa/);
  assert.throws(() => S.normalizeBackupSettings({ primary: { keep_days: 0 } }, base), /días/);
  assert.throws(() => S.normalizeBackupSettings({ mirror: { enabled: true } }, base), /Elige el disco/);
  assert.throws(
    () => S.normalizeBackupSettings({ primary: { dir: '/media/a' }, mirror: { enabled: true, dir: '/media/a/' } }, base),
    /misma carpeta/
  );
  const ok = S.normalizeBackupSettings(
    { schedule: { mode: 'weekly', time: '03:00', weekdays: [5, 1, 1, 9] }, primary: { dir: '/host/media/usb/gtz', keep_days: 14 }, mirror: { enabled: true, dir: '/host/mnt/nas/gtz', keep_days: 60 } },
    base
  );
  assert.deepEqual(ok.schedule.weekdays, [1, 5]);
  assert.equal(ok.primary.dir, '/host/media/usb/gtz');
  assert.equal(ok.mirror.keep_days, 60);
  // Desactivar la copia conserva la carpeta elegida para volver a activarla.
  const off = S.normalizeBackupSettings({ mirror: { enabled: false } }, ok);
  assert.equal(off.mirror.enabled, false);
  assert.equal(off.mirror.dir, '/host/mnt/nas/gtz');
});

test('guardar y leer la configuración', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gtz-bk-'));
  assert.equal(S.readBackupSettings(dir, {}).schedule.mode, 'daily');
  const next = { ...S.normalizeBackupSettings({ schedule: { mode: 'hours', every_hours: 8 } }, base), updated_at: '2026-12-09T00:00:00Z', updated_by: 'u1' };
  S.writeBackupSettings(dir, next);
  const back = S.readBackupSettings(dir, {});
  assert.equal(back.schedule.every_hours, 8);
  assert.equal(back.updated_by, 'u1');
  fs.writeFileSync(path.join(dir, S.SETTINGS_FILE), '{roto');
  assert.equal(S.readBackupSettings(dir, {}).schedule.mode, 'daily');
});

const MOUNTS = `overlay / overlay rw 0 0
proc /proc proc rw 0 0
/dev/sda1 /backups ext4 rw 0 0
/dev/sda1 /etc/hosts ext4 rw 0 0
/dev/sda1 /host/media ext4 rw 0 0
/dev/sdb1 /host/media/Disco\\040Externo ext4 rw 0 0
/dev/sdc1 /host/mnt/usb exfat rw 0 0
tmpfs /host/mnt/tmp tmpfs rw 0 0
//nas/share /mnt/nas cifs rw 0 0
`;

test('lectura de montajes y discos externos', () => {
  const mounts = D.parseMounts(MOUNTS);
  assert.ok(mounts.some((m) => m.mount_point === '/host/media/Disco Externo'));
  const ext = D.externalCandidates(mounts).map((m) => m.mount_point);
  assert.deepEqual(ext, ['/host/media', '/host/media/Disco Externo', '/host/mnt/usb', '/mnt/nas']);
  assert.equal(D.mountPointFor('/host/media/Disco Externo/gtz/nuevo', mounts).device, '/dev/sdb1');
  assert.equal(D.mountPointFor('/backups', mounts).mount_point, '/backups');
  // Carpeta en el disco externo → exige que siga montado; en la carpeta base, no.
  assert.equal(D.requiredMountFor('/host/media/Disco Externo/gtz', '/backups', mounts), '/host/media/Disco Externo');
  assert.equal(D.requiredMountFor('/backups/otra', '/backups', mounts), null);
  assert.equal(D.requiredMountFor('/var/lib/x', '/backups', mounts), null);
});

test('si el disco externo no está montado, no se escribe en la carpeta vacía', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gtz-dest-'));
  const mounts = D.parseMounts(MOUNTS);
  const missing = D.checkDestination(path.join(dir, 'gtz'), { homeDir: dir, mountPoint: '/host/media/OtroDisco', label: 'OtroDisco', mounts });
  assert.equal(missing.ok, false);
  assert.match(missing.message, /no está conectado/);
  assert.equal(fs.existsSync(path.join(dir, 'gtz')), false);
  const ok = D.checkDestination(path.join(dir, 'gtz'), { homeDir: dir, mounts });
  assert.equal(ok.ok, true);
  assert.equal(ok.same_disk_as_server, true);
  assert.ok(ok.free_bytes > 0);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'gtz')), []);
});

test('próximo respaldo en hora de planta (Ciudad de México, UTC-6)', () => {
  const tz = 'America/Mexico_City';
  const from = new Date('2026-12-09T15:58:00Z'); // miércoles 09:58 en planta
  const iso = (sch) => S.nextScheduledRun(sch, tz, from).toISOString();
  assert.equal(iso({ mode: 'daily', time: '02:15', every_hours: 6, weekdays: [] }), '2026-12-10T08:15:00.000Z');
  assert.equal(iso({ mode: 'hours', time: '00:10', every_hours: 6, weekdays: [] }), '2026-12-09T18:10:00.000Z');
  assert.equal(iso({ mode: 'weekly', time: '03:30', every_hours: 6, weekdays: [0] }), '2026-12-13T09:30:00.000Z');
  assert.equal(iso({ mode: 'weekly', time: '23:59', every_hours: 6, weekdays: [3] }), '2026-12-10T05:59:00.000Z');
  // Mismo día pero la hora ya pasó → la próxima semana.
  assert.equal(iso({ mode: 'weekly', time: '09:00', every_hours: 6, weekdays: [3] }), '2026-12-16T15:00:00.000Z');
});
