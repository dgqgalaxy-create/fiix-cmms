import fs from 'fs';
import path from 'path';

/**
 * Estado de los respaldos: último respaldo, última copia espejo (fuera del servidor) y
 * última prueba de restauración. Se guarda como JSON junto a los respaldos (BACKUP_DIR),
 * no en la base: así sobrevive a una restauración de la base y a reinicios.
 */

export interface BackupRunStatus {
  at: string;
  success: boolean;
  message: string;
  db_file: string | null;
  db_bytes: number | null;
  total_bytes: number | null;
  duration_sec: number;
  trigger: 'cron' | 'manual' | 'update';
}

export interface MirrorStatus {
  at: string;
  success: boolean;
  dir: string;
  copied: string[];
  message: string;
  same_disk: boolean;
}

export interface VerifyStatus {
  at: string;
  success: boolean;
  file: string | null;
  backup_at: string | null;
  message: string;
  restored: { users: number; workOrders: number; items: number; tables: number } | null;
  live: { users: number; workOrders: number; items: number; tables: number } | null;
  duration_sec: number;
}

export interface BackupStatusFile {
  last_backup?: BackupRunStatus;
  last_success_backup?: BackupRunStatus;
  last_mirror?: MirrorStatus;
  last_verify?: VerifyStatus;
  last_success_verify?: VerifyStatus;
  /** Último aviso enviado por respaldo atrasado (evita repetirlo cada hora). */
  stale_alert_at?: string;
}

export type BackupHealthLevel = 'ok' | 'warn' | 'error' | 'unknown';

export interface BackupHealth {
  level: BackupHealthLevel;
  headline: string;
  issues: string[];
  hours_since_backup: number | null;
  days_since_verify: number | null;
  mirror_configured: boolean;
  status: BackupStatusFile;
}

/** Un respaldo diario: más de 30 h sin uno bueno es aviso; más de 50 h (dos noches), error. */
export const BACKUP_WARN_HOURS = 30;
export const BACKUP_ERROR_HOURS = 50;
/** La prueba de restauración es semanal: más de 8 días sin una buena es aviso; más de 15, error. */
export const VERIFY_WARN_DAYS = 8;
export const VERIFY_ERROR_DAYS = 15;

const STATUS_FILE = '.backup-status.json';

export function statusPath(backupDir: string): string {
  return path.join(backupDir, STATUS_FILE);
}

export function readBackupStatus(backupDir: string): BackupStatusFile {
  try {
    const raw = fs.readFileSync(statusPath(backupDir), 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as BackupStatusFile) : {};
  } catch {
    return {};
  }
}

export function writeBackupStatus(backupDir: string, patch: Partial<BackupStatusFile>): BackupStatusFile {
  const next = { ...readBackupStatus(backupDir), ...patch };
  try {
    fs.mkdirSync(backupDir, { recursive: true });
    const tmp = `${statusPath(backupDir)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
    fs.renameSync(tmp, statusPath(backupDir));
  } catch (error) {
    console.error('[Backup] No se pudo guardar el estado de respaldos:', error);
  }
  return next;
}

const hoursBetween = (from: string | undefined, now: number) =>
  from ? Math.max(0, (now - new Date(from).getTime()) / 3_600_000) : null;

/**
 * Evalúa la salud de los respaldos. Pura (sin E/S) para poder probarla:
 * recibe el estado guardado, si hay carpeta espejo configurada y la hora actual.
 */
export function evaluateBackupHealth(
  status: BackupStatusFile,
  mirrorConfigured: boolean,
  now: number = Date.now()
): BackupHealth {
  const issues: string[] = [];
  let level: BackupHealthLevel = 'ok';
  const raise = (to: BackupHealthLevel) => {
    const order: BackupHealthLevel[] = ['ok', 'unknown', 'warn', 'error'];
    if (order.indexOf(to) > order.indexOf(level)) level = to;
  };

  const hoursSince = hoursBetween(status.last_success_backup?.at, now);
  if (hoursSince === null) {
    raise('unknown');
    issues.push('Aún no hay registro de un respaldo exitoso (el primero corre a las 2:15 a. m. o con «Crear respaldo»).');
  } else if (hoursSince > BACKUP_ERROR_HOURS) {
    raise('error');
    issues.push(`El último respaldo bueno es de hace ${Math.floor(hoursSince / 24)} días.`);
  } else if (hoursSince > BACKUP_WARN_HOURS) {
    raise('warn');
    issues.push(`El último respaldo bueno es de hace ${Math.round(hoursSince)} h (se espera uno diario).`);
  }
  if (status.last_backup && !status.last_backup.success) {
    raise(hoursSince !== null && hoursSince <= BACKUP_WARN_HOURS ? 'warn' : 'error');
    issues.push(`El último intento de respaldo falló: ${status.last_backup.message}`);
  }

  if (mirrorConfigured) {
    if (!status.last_mirror) {
      raise('warn');
      issues.push('La copia fuera del servidor está configurada pero aún no se ha hecho ninguna.');
    } else if (!status.last_mirror.success) {
      raise('warn');
      issues.push(`La última copia fuera del servidor falló: ${status.last_mirror.message}`);
    } else if (status.last_mirror.same_disk) {
      raise('warn');
      issues.push('La carpeta espejo está en el mismo disco que los respaldos: si el disco falla, se pierden ambas.');
    }
  } else {
    raise('warn');
    issues.push('No hay copia fuera del servidor (BACKUP_MIRROR_DIR): si el disco del servidor falla, se pierden los respaldos.');
  }

  const verifyHours = hoursBetween(status.last_success_verify?.at, now);
  const daysSinceVerify = verifyHours === null ? null : verifyHours / 24;
  if (daysSinceVerify === null) {
    raise('warn');
    issues.push('Todavía no se ha probado restaurar un respaldo (la prueba corre los domingos 3:30 a. m.).');
  } else if (daysSinceVerify > VERIFY_ERROR_DAYS) {
    raise('error');
    issues.push(`La última prueba de restauración exitosa fue hace ${Math.floor(daysSinceVerify)} días.`);
  } else if (daysSinceVerify > VERIFY_WARN_DAYS) {
    raise('warn');
    issues.push(`La última prueba de restauración exitosa fue hace ${Math.floor(daysSinceVerify)} días (se espera una por semana).`);
  }
  if (status.last_verify && !status.last_verify.success) {
    raise('error');
    issues.push(`La última prueba de restauración falló: ${status.last_verify.message}`);
  }

  const headline =
    hoursSince === null
      ? 'Sin respaldos registrados'
      : `Último respaldo hace ${formatAge(hoursSince)}`;

  return {
    level,
    headline,
    issues,
    hours_since_backup: hoursSince === null ? null : Number(hoursSince.toFixed(1)),
    days_since_verify: daysSinceVerify === null ? null : Number(daysSinceVerify.toFixed(1)),
    mirror_configured: mirrorConfigured,
    status,
  };
}

export function formatAge(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${Math.round(hours)} h`;
  return `${Math.floor(hours / 24)} días`;
}

/**
 * Compara la base restaurada contra la base en uso. Pura, para pruebas.
 * Falla si la restaurada no tiene usuarios teniendo la en uso, o si le faltan muchas tablas.
 * Tablas nuevas creadas después del respaldo (p. ej. tras actualizar) solo avisan.
 */
export function judgeRestoredCounts(
  restored: { users: number; workOrders: number; items: number; tables: number },
  live: { users: number; workOrders: number; items: number; tables: number } | null
): { ok: boolean; message: string } {
  const summary = `${restored.tables} tablas, ${restored.users} usuarios, ${restored.workOrders} OT, ${restored.items} repuestos`;
  if (restored.tables === 0) return { ok: false, message: 'La base restaurada no tiene tablas.' };
  if (!live) return { ok: true, message: `Restauración correcta: ${summary}.` };
  if (live.users > 0 && restored.users === 0) {
    return { ok: false, message: `La base restaurada no tiene usuarios (la base en uso tiene ${live.users}).` };
  }
  if (live.workOrders >= 20 && restored.workOrders < live.workOrders * 0.5) {
    return {
      ok: false,
      message: `La base restaurada tiene ${restored.workOrders} OT y la base en uso ${live.workOrders}: el respaldo parece incompleto.`,
    };
  }
  const missingTables = live.tables - restored.tables;
  if (missingTables > 5) {
    return { ok: false, message: `A la base restaurada le faltan ${missingTables} tablas respecto a la base en uso.` };
  }
  const note = missingTables > 0 ? ` (${missingTables} tabla(s) nuevas desde el respaldo)` : '';
  return { ok: true, message: `Restauración correcta: ${summary}${note}.` };
}
