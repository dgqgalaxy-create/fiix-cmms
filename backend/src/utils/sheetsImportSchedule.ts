import cron, { type ScheduledTask } from 'node-cron';
import prisma from '../config/prisma';
import {
  describeSchedule,
  nextScheduledRun,
  normalizeSchedule,
  scheduleToCron,
  type BackupSchedule,
} from './backupSettings';
import { CHECKLIST_TZ } from './checklistReminder';
import { notifyAdmins } from './backupMonitor';
import { resolveImportTimeoutMs, startImportGuard } from './importCancel';
import { tryStartImportJob } from './maintenance';
import { getDriveApiKey } from './googleDriveImport';
import { runSheetsImportJob } from './sheetsImportJob';

/**
 * Importación programada de Google Sheets (Opciones de Desarrollador → Importar desde Google Sheets).
 * Usa la misma frecuencia que los respaldos (diario, cada N horas o días de la semana, hora de planta)
 * y las mismas opciones del botón manual («Fotos desde Google Drive», «Dejar activos intactos»).
 * Se guarda en SystemSettings.sheets_import_schedule junto con el resultado de la última corrida.
 */

export type SheetsImportLastRun = {
  at: string;
  /** ok: terminó bien · error: falló o se canceló · skipped: no corrió (otra importación en curso). */
  status: 'ok' | 'error' | 'skipped';
  message: string;
};

export type SheetsImportSchedule = {
  enabled: boolean;
  schedule: BackupSchedule;
  use_google_drive: boolean;
  skip_assets: boolean;
  /** Avisar a los Administradores también cuando termina bien (los errores siempre se avisan). */
  notify_success: boolean;
  updated_at: string | null;
  updated_by: string | null;
  last_run: SheetsImportLastRun | null;
};

export const SHEETS_IMPORT_LINK = '/settings?tab=developer';

export function defaultSheetsImportSchedule(): SheetsImportSchedule {
  return {
    enabled: false,
    schedule: { mode: 'daily', time: '05:30', every_hours: 6, weekdays: [1, 2, 3, 4, 5] },
    use_google_drive: true,
    skip_assets: true,
    notify_success: false,
    updated_at: null,
    updated_by: null,
    last_run: null,
  };
}

/** Lee lo guardado y completa lo que falte con los valores por omisión (nunca lanza). */
export function parseSheetsImportSchedule(raw: unknown): SheetsImportSchedule {
  const base = defaultSheetsImportSchedule();
  const r = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  let schedule = base.schedule;
  try {
    schedule = normalizeSchedule(r.schedule, base.schedule);
  } catch {
    /* frecuencia inválida guardada: se usa la de omisión */
  }
  const last = r.last_run && typeof r.last_run === 'object' ? r.last_run : null;
  return {
    enabled: r.enabled === true,
    schedule,
    use_google_drive: typeof r.use_google_drive === 'boolean' ? r.use_google_drive : base.use_google_drive,
    skip_assets: typeof r.skip_assets === 'boolean' ? r.skip_assets : base.skip_assets,
    notify_success: r.notify_success === true,
    updated_at: typeof r.updated_at === 'string' ? r.updated_at : null,
    updated_by: typeof r.updated_by === 'string' ? r.updated_by : null,
    last_run:
      last && typeof last.at === 'string' && ['ok', 'error', 'skipped'].includes(last.status)
        ? { at: last.at, status: last.status, message: String(last.message || '').slice(0, 1000) }
        : null,
  };
}

/**
 * Valida lo que manda la pantalla sobre lo guardado. Lanza BackupSettingsError (mensaje para el
 * usuario) si la frecuencia no es válida. No toca last_run.
 */
export function normalizeSheetsImportSchedule(input: any, current: SheetsImportSchedule): SheetsImportSchedule {
  const s = input && typeof input === 'object' ? input : {};
  return {
    ...current,
    enabled: s.enabled === undefined ? current.enabled : Boolean(s.enabled),
    schedule: normalizeSchedule(s.schedule, current.schedule),
    use_google_drive: s.use_google_drive === undefined ? current.use_google_drive : Boolean(s.use_google_drive),
    skip_assets: s.skip_assets === undefined ? current.skip_assets : Boolean(s.skip_assets),
    notify_success: s.notify_success === undefined ? current.notify_success : Boolean(s.notify_success),
  };
}

export async function getSheetsImportSchedule(): Promise<SheetsImportSchedule> {
  const row = await prisma.systemSettings.findFirst({ select: { sheets_import_schedule: true } });
  return parseSheetsImportSchedule(row?.sheets_import_schedule);
}

export async function saveSheetsImportSchedule(next: SheetsImportSchedule): Promise<void> {
  const row = await prisma.systemSettings.findFirst({ select: { id: true } });
  const data = { sheets_import_schedule: next as unknown as object };
  if (row) await prisma.systemSettings.update({ where: { id: row.id }, data });
  else await prisma.systemSettings.create({ data });
}

async function recordLastRun(lastRun: SheetsImportLastRun): Promise<void> {
  try {
    const current = await getSheetsImportSchedule();
    await saveSheetsImportSchedule({ ...current, last_run: lastRun });
  } catch (error) {
    console.error('[Sheets] No se pudo guardar el resultado de la importación programada:', error);
  }
}

const short = (text: string, max = 300) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Corre la importación con la configuración guardada (la llama el programador). */
export async function runScheduledSheetsImport(): Promise<SheetsImportLastRun | null> {
  const cfg = await getSheetsImportSchedule();
  if (!cfg.enabled) return null;
  const at = new Date().toISOString();

  if (!(await tryStartImportJob('Importación programada de Google Sheets en curso. Modo solo lectura.'))) {
    const lastRun: SheetsImportLastRun = {
      at,
      status: 'skipped',
      message: 'No se importó: ya había otra importación en curso.',
    };
    await recordLastRun(lastRun);
    await notifyAdmins('Importación programada omitida', lastRun.message, SHEETS_IMPORT_LINK);
    return lastRun;
  }

  console.log('[Sheets] Iniciando importación programada de Google Sheets…');
  const signal = startImportGuard(await resolveImportTimeoutMs());
  const outcome = await runSheetsImportJob({
    userId: null,
    useGoogleDrive: cfg.use_google_drive && Boolean(getDriveApiKey()),
    skipAssets: cfg.skip_assets,
    signal,
    scheduled: true,
  });
  const lastRun: SheetsImportLastRun = {
    at,
    status: outcome.ok ? 'ok' : 'error',
    message: short(outcome.message),
  };
  await recordLastRun(lastRun);
  console.log(`[Sheets] Importación programada: ${lastRun.status} — ${lastRun.message}`);
  if (!outcome.ok) {
    await notifyAdmins(
      outcome.cancelled ? 'Importación programada detenida' : 'Falló la importación programada',
      short(outcome.message, 220),
      SHEETS_IMPORT_LINK
    );
  } else if (cfg.notify_success) {
    await notifyAdmins('Importación programada terminada', short(outcome.message, 220), SHEETS_IMPORT_LINK);
  }
  return lastRun;
}

let sheetsTask: ScheduledTask | null = null;
let sheetsCronExpr = '';

/**
 * Programa (o reprograma) la importación según lo guardado. Se llama al arrancar y al guardar.
 * Desactivada: no queda ninguna tarea.
 */
export async function scheduleSheetsImport(cfg?: SheetsImportSchedule): Promise<{ enabled: boolean; label: string; cron: string }> {
  const settings = cfg ?? (await getSheetsImportSchedule());
  const label = describeSchedule(settings.schedule);
  if (!settings.enabled) {
    if (sheetsTask) {
      void sheetsTask.destroy();
      sheetsTask = null;
      sheetsCronExpr = '';
      console.log('[Sheets] Importación programada desactivada.');
    }
    return { enabled: false, label, cron: '' };
  }
  const expr = scheduleToCron(settings.schedule);
  if (sheetsTask && expr === sheetsCronExpr) return { enabled: true, label, cron: expr };
  if (sheetsTask) void sheetsTask.destroy();
  sheetsTask = cron.schedule(
    expr,
    async () => {
      try {
        await runScheduledSheetsImport();
      } catch (error) {
        console.error('[Sheets] Error en la importación programada:', error);
      }
    },
    { timezone: CHECKLIST_TZ, name: 'importacion-sheets', noOverlap: true }
  );
  sheetsCronExpr = expr;
  console.log(`[Sheets] Importación programada: ${label} (cron «${expr}», ${CHECKLIST_TZ})`);
  return { enabled: true, label, cron: expr };
}

/** Próxima importación programada (null si está desactivada). */
export function nextSheetsImportRun(cfg: SheetsImportSchedule, from: Date = new Date()): Date | null {
  if (!cfg.enabled) return null;
  return nextScheduledRun(cfg.schedule, CHECKLIST_TZ, from);
}

/** Corridas de una frecuencia en los próximos `days` días (para detectar choques con el respaldo). */
export function upcomingRuns(schedule: BackupSchedule, days = 8, from: Date = new Date()): Date[] {
  const runs: Date[] = [];
  const limit = from.getTime() + days * 24 * 3_600_000;
  let cursor = from;
  for (let i = 0; i < 200; i++) {
    const next = nextScheduledRun(schedule, CHECKLIST_TZ, cursor);
    if (!next || next.getTime() > limit) break;
    runs.push(next);
    cursor = next;
  }
  return runs;
}

/**
 * ¿Alguna importación cae a menos de `marginMin` minutos de un respaldo automático?
 * Mientras se importa, el respaldo programado se salta (la app está en solo lectura).
 */
export function clashesWithBackup(importSchedule: BackupSchedule, backupSchedule: BackupSchedule, marginMin = 45): boolean {
  const imports = upcomingRuns(importSchedule);
  const backups = upcomingRuns(backupSchedule);
  const margin = marginMin * 60_000;
  return imports.some((i) => backups.some((b) => Math.abs(i.getTime() - b.getTime()) < margin));
}
