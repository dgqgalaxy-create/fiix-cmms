/**
 * Prueba de integración AISLADA de respaldos comprobados:
 *  A) runBackup crea el respaldo, guarda el estado y lo copia a la carpeta espejo.
 *  B) verifyLatestBackup restaura en una base temporal, cuenta datos y la borra.
 *  C) Un respaldo dañado hace fallar la prueba (y no toca la base en uso).
 *  D) Carpeta espejo inexistente → el respaldo sigue siendo válido, la copia falla y se reporta.
 *  E) Retención de la carpeta espejo.
 * Base temporal fiix_cmms_test_backup; carpetas temporales. Nunca toca la base operativa.
 */
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { execFileSync } from 'child_process';
import prisma from '../src/config/prisma';
import {
  runBackup,
  verifyLatestBackup,
  getBackupHealth,
  mirrorBackupFiles,
  BACKUP_DIR,
  getMirrorDir,
  restoreCheckDbName,
} from '../src/utils/backupService';
import { readBackupStatus } from '../src/utils/backupStatus';

const BACKUP_MIRROR_DIR = getMirrorDir();

async function main() {
  const url = process.env.DATABASE_URL ?? '';
  assert.ok(url.includes('fiix_cmms_test_backup'), `Negado: DATABASE_URL no es de prueba (${url})`);
  assert.ok(BACKUP_DIR.includes('gtz-backup-test'), 'BACKUP_DIR debe ser temporal');
  assert.ok(BACKUP_MIRROR_DIR.includes('gtz-backup-test'), 'BACKUP_MIRROR_DIR debe ser temporal');

  const admin = await prisma.user.create({
    data: { name: 'Admin', email: 'admin-backup@test.local', password_hash: 'x', role: 'ADMINISTRADOR' },
  });
  const asset = await prisma.asset.create({
    data: { internal_code: 'BK-1', name: 'Equipo respaldo', brand: 'B', model: 'M', status: 'OPERATIVO' },
  });
  const mkWo = (title: string) =>
    prisma.workOrder.create({ data: { title, asset_id: asset.id, created_by_id: admin.id, status: 'PENDIENTE' } });
  for (let i = 0; i < 3; i++) await mkWo(`OT ${i}`);

  // A) Respaldo + espejo
  const backup = await runBackup('manual');
  assert.equal(backup.success, true, backup.message);
  const status = readBackupStatus(BACKUP_DIR);
  assert.equal(status.last_success_backup?.success, true);
  assert.equal(status.last_success_backup?.trigger, 'manual');
  assert.ok((status.last_success_backup?.db_bytes ?? 0) > 64);
  assert.equal(status.last_mirror?.success, true, status.last_mirror?.message);
  const dbFile = status.last_success_backup!.db_file!;
  assert.ok(fs.existsSync(path.join(BACKUP_MIRROR_DIR, dbFile)), 'el dump debe estar en la carpeta espejo');
  assert.ok(!fs.readdirSync(BACKUP_MIRROR_DIR).some((f) => f.endsWith('.tmp')), 'no deben quedar .tmp');
  console.log(`  ✓ A: respaldo ${dbFile} y copia espejo (${status.last_mirror?.copied.length} archivos)`);

  // B) Prueba de restauración
  await mkWo('OT posterior');
  const verify = await verifyLatestBackup();
  assert.equal(verify.success, true, verify.message);
  assert.equal(verify.restored?.users, 1);
  assert.equal(verify.restored?.workOrders, 3, 'la restaurada tiene las 3 OT del respaldo');
  assert.equal(verify.live?.workOrders, 4, 'la base en uso tiene 4 OT');
  const tempDb = restoreCheckDbName('fiix_cmms_test_backup');
  const adminUrl = url.replace(/\/fiix_cmms_test_backup.*$/, '/postgres');
  const exists = execFileSync('psql', [adminUrl, '-tAc', `SELECT count(*) FROM pg_database WHERE datname='${tempDb}'`]).toString().trim();
  assert.equal(exists, '0', 'la base temporal se debe borrar al terminar');
  assert.equal(await prisma.workOrder.count(), 4, 'la base en uso no cambia');
  console.log(`  ✓ B: restauración comprobada (${verify.message})`);

  // Salud: respaldo y prueba al día; en esta prueba el espejo está en el mismo disco
  // (carpeta temporal), así que el único aviso debe ser ese.
  const health = getBackupHealth();
  assert.deepEqual(health.issues.length, 1, JSON.stringify(health.issues));
  assert.ok(health.issues[0].includes('mismo disco'));
  assert.equal(health.level, 'warn');
  assert.ok(health.headline.startsWith('Último respaldo hace'));
  console.log('  ✓ B2: indicador de salud: al día, con aviso de «mismo disco»');

  // C) Respaldo dañado: SQL roto a la mitad
  const broken = 'fiix_20991231_2359.sql.gz';
  const sql = zlib.gunzipSync(fs.readFileSync(path.join(BACKUP_DIR, dbFile))).toString('utf8');
  fs.writeFileSync(path.join(BACKUP_DIR, broken), zlib.gzipSync(sql.slice(0, Math.floor(sql.length / 2)) + '\nESTO NO ES SQL;\n'));
  const bad = await verifyLatestBackup(broken);
  assert.equal(bad.success, false, 'un respaldo dañado no debe pasar');
  assert.equal(getBackupHealth().level, 'error');
  assert.equal(await prisma.workOrder.count(), 4, 'la base en uso no cambia');
  fs.unlinkSync(path.join(BACKUP_DIR, broken));
  console.log(`  ✓ C: respaldo dañado detectado (${bad.message.slice(0, 80)}…)`);

  // D) Espejo no disponible: se reporta sin invalidar el respaldo
  const mirrorTmp = `${BACKUP_MIRROR_DIR}-desmontado`;
  fs.renameSync(BACKUP_MIRROR_DIR, mirrorTmp);
  const mirror = mirrorBackupFiles([path.join(BACKUP_DIR, dbFile)]);
  assert.equal(mirror.success, false);
  assert.ok(mirror.message.includes('no existe'), mirror.message);
  fs.renameSync(mirrorTmp, BACKUP_MIRROR_DIR);
  console.log('  ✓ D: carpeta espejo no montada → se reporta el fallo');

  // E) Retención de la carpeta espejo (30 días por omisión)
  const old = path.join(BACKUP_MIRROR_DIR, 'fiix_20200101_0000.sql.gz');
  fs.writeFileSync(old, 'viejo');
  mirrorBackupFiles([path.join(BACKUP_DIR, dbFile)]);
  assert.equal(fs.existsSync(old), false, 'los respaldos viejos del espejo se eliminan');
  assert.ok(fs.existsSync(path.join(BACKUP_MIRROR_DIR, dbFile)));
  console.log('  ✓ E: retención de la carpeta espejo');

  console.log('\nTodas las comprobaciones de respaldos pasaron ✔');
}

main()
  .then(async () => {
    await prisma.$disconnect();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error(err);
    await prisma.$disconnect().catch(() => undefined);
    process.exit(1);
  });
