import prisma from '../config/prisma';
import { getIO } from './socket';
import { sendWebPushToUsers } from './webPush';
import cron, { type ScheduledTask } from 'node-cron';
import { getBackupHealth, runBackup, verifyLatestBackup, BACKUP_DIR, getBackupSettings } from './backupService';
import { readBackupStatus, writeBackupStatus } from './backupStatus';
import { scheduleToCron, describeSchedule, nextScheduledRun } from './backupSettings';
import { getSharedMaintenanceState } from './maintenance';
import { CHECKLIST_TZ } from './checklistReminder';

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

let backupTask: ScheduledTask | null = null;
let backupCronExpr = '';

/**
 * Programa (o reprograma) el respaldo automático con la frecuencia configurada en la app.
 * Se llama al arrancar y cada vez que se guarda la configuración.
 */
export function scheduleAutomaticBackup(): { cron: string; label: string } {
  const schedule = getBackupSettings().schedule;
  const expr = scheduleToCron(schedule);
  const label = describeSchedule(schedule);
  if (backupTask && expr === backupCronExpr) return { cron: expr, label };
  if (backupTask) void backupTask.destroy();
  backupTask = cron.schedule(
    expr,
    async () => {
      if ((await getSharedMaintenanceState()).active) return;
      console.log('Running scheduled backup...');
      try {
        await scheduledBackup();
      } catch (error) {
        console.error('Error running scheduled backup:', error);
      }
    },
    { timezone: CHECKLIST_TZ, name: 'respaldo-automatico', noOverlap: true }
  );
  backupCronExpr = expr;
  console.log(`[Backup] Respaldo automático programado: ${label} (cron «${expr}», ${CHECKLIST_TZ})`);
  return { cron: expr, label };
}

/** Fecha del próximo respaldo automático (null si aún no se programa). */
export function getNextBackupRun(): Date | null {
  if (!backupTask) return null;
  return nextScheduledRun(getBackupSettings().schedule, CHECKLIST_TZ);
}

/** Respaldo programado (frecuencia configurable). Avisa si falla la base o la copia de seguridad. */
export async function scheduledBackup(): Promise<void> {
  const result = await runBackup('cron');
  console.log(`Backup result: ${result.message}`);
  if (!result.success) {
    await notifyAdmins('⚠️ Falló el respaldo automático', short(result.message));
    return;
  }
  const mirror = readBackupStatus(BACKUP_DIR).last_mirror;
  if (mirror && !mirror.success && Date.now() - new Date(mirror.at).getTime() < 3_600_000) {
    await notifyAdmins('⚠️ Falló la copia de seguridad en el otro disco', short(mirror.message));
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
 * a la hora programada, el disco externo se desconectó o el cron no corre), avisa una vez al día.
 */
export async function checkBackupFreshness(): Promise<void> {
  const health = getBackupHealth();
  if (health.level !== 'error') return;
  const last = readBackupStatus(BACKUP_DIR).stale_alert_at;
  if (last && Date.now() - new Date(last).getTime() < 20 * 3_600_000) return;
  writeBackupStatus(BACKUP_DIR, { stale_alert_at: new Date().toISOString() });
  await notifyAdmins('⚠️ Respaldos en riesgo', short(health.issues.join(' ')));
}
