import prisma from '../config/prisma';
import { getIO } from './socket';
import { sendWebPushToUsers } from './webPush';
import { getBackupHealth, runBackup, verifyLatestBackup, BACKUP_DIR } from './backupService';
import { readBackupStatus, writeBackupStatus } from './backupStatus';

/**
 * Tareas programadas de respaldo con aviso a los administradores cuando algo falla.
 * El aviso llega a la campana de la app y como notificación push.
 */

const BACKUP_LINK = '/settings?tab=developer';

export async function notifyAdmins(title: string, message: string, link = BACKUP_LINK): Promise<void> {
  try {
    const admins = await prisma.user.findMany({
      where: { role: 'ADMINISTRADOR', is_active: true },
      select: { id: true },
    });
    const ids = admins.map((a) => a.id);
    if (!ids.length) return;
    await prisma.appNotification.createMany({ data: ids.map((user_id) => ({ user_id, title, message, link })) });
    try {
      getIO().emit('new_notification');
    } catch {
      /* socket aún no listo */
    }
    await sendWebPushToUsers(ids, { title, body: message, url: link });
  } catch (error) {
    console.error('[Backup] No se pudo avisar a los administradores:', error);
  }
}

const short = (text: string, max = 220) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Respaldo diario (cron 2:15). Avisa si falla la base o la copia espejo. */
export async function scheduledBackup(): Promise<void> {
  const result = await runBackup('cron');
  console.log(`Backup result: ${result.message}`);
  if (!result.success) {
    await notifyAdmins('⚠️ Falló el respaldo automático', short(result.message));
    return;
  }
  const mirror = readBackupStatus(BACKUP_DIR).last_mirror;
  if (mirror && !mirror.success && Date.now() - new Date(mirror.at).getTime() < 3_600_000) {
    await notifyAdmins('⚠️ Falló la copia de respaldo fuera del servidor', short(mirror.message));
  }
}

/** Prueba de restauración semanal (cron domingo 3:30). */
export async function scheduledRestoreCheck(): Promise<void> {
  const result = await verifyLatestBackup();
  if (!result.success) {
    await notifyAdmins('⚠️ La prueba de restauración del respaldo falló', short(result.message));
  }
}

/**
 * Vigilancia diaria (9:10): si los respaldos están en rojo (p. ej. el servidor estuvo apagado
 * a las 2:15 o el cron no corre), avisa una vez al día.
 */
export async function checkBackupFreshness(): Promise<void> {
  const health = getBackupHealth();
  if (health.level !== 'error') return;
  const last = readBackupStatus(BACKUP_DIR).stale_alert_at;
  if (last && Date.now() - new Date(last).getTime() < 20 * 3_600_000) return;
  writeBackupStatus(BACKUP_DIR, { stale_alert_at: new Date().toISOString() });
  await notifyAdmins('⚠️ Respaldos en riesgo', short(health.issues.join(' ')));
}
