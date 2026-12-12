import fs from 'fs';
import path from 'path';

/**
 * Configuración de respaldos editable desde la app (Opciones de Desarrollador → Respaldo del servidor):
 * frecuencia, carpeta del respaldo automático, copia de seguridad en otro disco y cuántos días conservar.
 *
 * Se guarda como JSON en la carpeta base de respaldos (BACKUP_DIR del .env), no en la base de datos:
 * así restaurar un respaldo viejo no regresa la configuración, y sigue funcionando aunque la base falle.
 * Sin archivo, se usan los valores del .env (comportamiento anterior: diario 2:15, 7 días).
 */

export type BackupScheduleMode = 'daily' | 'hours' | 'weekly';

export type BackupSchedule = {
  mode: BackupScheduleMode;
  /** Hora local de planta HH:MM (diario y semanal; en «cada N horas» marca el minuto y la hora de arranque). */
  time: string;
  /** Solo en mode = 'hours'. */
  every_hours: number;
  /** Solo en mode = 'weekly': 0 = domingo … 6 = sábado. */
  weekdays: number[];
};

export type BackupDestination = {
  /** Carpeta. En el respaldo automático, null = carpeta base (BACKUP_DIR). */
  dir: string | null;
  keep_days: number;
  /**
   * Punto de montaje del disco donde vive la carpeta (p. ej. /host/media/respaldo) cuando no es el
   * disco del sistema. Si al respaldar ese disco ya no está montado, se falla con aviso en lugar de
   * escribir en la carpeta vacía del disco del servidor.
   */
  mount_point: string | null;
  /** Nombre amigable del disco para mostrar. */
  label: string | null;
};

export type BackupSettings = {
  schedule: BackupSchedule;
  primary: BackupDestination;
  mirror: BackupDestination & { enabled: boolean };
  updated_at: string | null;
  updated_by: string | null;
};

export const SETTINGS_FILE = '.backup-settings.json';
export const ALLOWED_EVERY_HOURS = [2, 3, 4, 6, 8, 12];
export const KEEP_DAYS_RANGE = { min: 1, max: 365 };

export function defaultBackupSettings(env: NodeJS.ProcessEnv = process.env): BackupSettings {
  const mirrorDir = (env.BACKUP_MIRROR_DIR || '').trim();
  return {
    schedule: { mode: 'daily', time: '02:15', every_hours: 6, weekdays: [0] },
    primary: { dir: null, keep_days: 7, mount_point: null, label: null },
    mirror: {
      enabled: Boolean(mirrorDir),
      dir: mirrorDir ? path.resolve(mirrorDir) : null,
      keep_days: clampInt(Number(env.BACKUP_MIRROR_KEEP_DAYS) || 30, KEEP_DAYS_RANGE.min, KEEP_DAYS_RANGE.max),
      mount_point: null,
      label: null,
    },
    updated_at: null,
    updated_by: null,
  };
}

function clampInt(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, Math.round(n)));
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export class BackupSettingsError extends Error {}

/**
 * Valida y normaliza lo que manda la pantalla. Lanza BackupSettingsError con un mensaje para el usuario.
 * No revisa el disco (eso lo hace checkDestination); solo forma y rangos.
 */
/**
 * Valida la frecuencia (diario / cada N horas / días de la semana). La usan los respaldos y la
 * importación programada de Google Sheets. Lanza BackupSettingsError con un mensaje para el usuario.
 */
export function normalizeSchedule(input: any, base: BackupSchedule): BackupSchedule {
  const sch = input && typeof input === 'object' ? input : {};
  const mode: BackupScheduleMode = ['daily', 'hours', 'weekly'].includes(sch.mode) ? sch.mode : base.mode;
  const time = typeof sch.time === 'string' ? sch.time.trim() : base.time;
  if (!TIME_RE.test(time)) throw new BackupSettingsError('La hora debe tener el formato HH:MM (24 h).');
  const everyHours = sch.every_hours === undefined ? base.every_hours : Number(sch.every_hours);
  if (mode === 'hours' && !ALLOWED_EVERY_HOURS.includes(everyHours)) {
    throw new BackupSettingsError(`«Cada N horas» admite: ${ALLOWED_EVERY_HOURS.join(', ')}.`);
  }
  const weekdaysRaw: unknown[] = Array.isArray(sch.weekdays) ? sch.weekdays : base.weekdays;
  const weekdays = [...new Set(weekdaysRaw.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
  if (mode === 'weekly' && weekdays.length === 0) throw new BackupSettingsError('Elige al menos un día de la semana.');
  return {
    mode,
    time,
    every_hours: ALLOWED_EVERY_HOURS.includes(everyHours) ? everyHours : base.every_hours,
    weekdays: weekdays.length ? weekdays : [0],
  };
}

export function normalizeBackupSettings(input: any, base: BackupSettings): BackupSettings {
  const s = input && typeof input === 'object' ? input : {};
  const schedule = normalizeSchedule(s.schedule, base.schedule);

  const dest = (raw: any, fallback: BackupDestination, allowNullDir: boolean): BackupDestination => {
    const r = raw && typeof raw === 'object' ? raw : {};
    let dir: string | null = r.dir === undefined ? fallback.dir : r.dir;
    if (typeof dir === 'string') dir = dir.trim() || null;
    if (dir !== null && typeof dir !== 'string') throw new BackupSettingsError('Carpeta inválida.');
    if (dir && !path.isAbsolute(dir)) throw new BackupSettingsError(`La carpeta debe ser una ruta completa: ${dir}`);
    if (!dir && !allowNullDir) throw new BackupSettingsError('Elige el disco o la carpeta de la copia de seguridad.');
    const keepRaw = r.keep_days === undefined ? fallback.keep_days : Number(r.keep_days);
    if (!Number.isFinite(keepRaw) || keepRaw < KEEP_DAYS_RANGE.min || keepRaw > KEEP_DAYS_RANGE.max) {
      throw new BackupSettingsError(`Los días a conservar van de ${KEEP_DAYS_RANGE.min} a ${KEEP_DAYS_RANGE.max}.`);
    }
    return {
      dir: dir ? path.resolve(dir) : null,
      keep_days: Math.round(keepRaw),
      mount_point: typeof r.mount_point === 'string' && r.mount_point ? r.mount_point : r.mount_point === null ? null : fallback.mount_point,
      label: typeof r.label === 'string' ? r.label.slice(0, 80) : r.label === null ? null : fallback.label,
    };
  };

  const m = s.mirror && typeof s.mirror === 'object' ? s.mirror : {};
  const mirrorEnabled = m.enabled === undefined ? base.mirror.enabled : Boolean(m.enabled);
  const primary = dest(s.primary, base.primary, true);
  const mirror = mirrorEnabled
    ? { ...dest(m, base.mirror, false), enabled: true }
    : { ...base.mirror, ...(m.keep_days !== undefined ? { keep_days: dest({ keep_days: m.keep_days }, base.mirror, true).keep_days } : {}), enabled: false };

  if (mirror.enabled && mirror.dir && primary.dir && path.resolve(mirror.dir) === path.resolve(primary.dir)) {
    throw new BackupSettingsError('La copia de seguridad no puede ir en la misma carpeta que el respaldo automático.');
  }

  return {
    schedule,
    primary,
    mirror,
    updated_at: base.updated_at,
    updated_by: base.updated_by,
  };
}

/** Expresión de node-cron para la frecuencia elegida (en la zona horaria de la planta). */
export function scheduleToCron(schedule: BackupSchedule): string {
  const [hh, mm] = schedule.time.split(':').map(Number);
  // Cada N horas: las horas de la secuencia que pasa por la hora elegida (cada 6 h desde 02:15 → 2,8,14,20).
  if (schedule.mode === 'hours') return `${mm} ${scheduleHours(schedule).join(',')} * * *`;
  if (schedule.mode === 'weekly') return `${mm} ${hh} * * ${schedule.weekdays.join(',')}`;
  return `${mm} ${hh} * * *`;
}

/** Horas del día en que corre (hora de planta). */
export function scheduleHours(schedule: BackupSchedule): number[] {
  const hh = Number(schedule.time.split(':')[0]);
  if (schedule.mode !== 'hours') return [hh];
  const hours: number[] = [];
  for (let h = hh % schedule.every_hours; h < 24; h += schedule.every_hours) hours.push(h);
  return hours;
}

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/**
 * Próximo respaldo programado después de `from`, en la zona horaria de la planta.
 * (No se usa getNextRun de node-cron: con día de la semana devuelve fechas equivocadas.)
 */
export function nextScheduledRun(schedule: BackupSchedule, timeZone: string, from: Date = new Date()): Date | null {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
  const partsOf = (d: Date) => {
    const parts = Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value]));
    return { hour: Number(parts.hour), minute: Number(parts.minute), weekday: WEEKDAY_INDEX[parts.weekday] };
  };
  const mm = Number(schedule.time.split(':')[1]);
  const hours = scheduleHours(schedule);
  const days = schedule.mode === 'weekly' ? schedule.weekdays : [0, 1, 2, 3, 4, 5, 6];
  // Siguiente minuto exacto; luego al minuto mm de la planta; luego de hora en hora (hasta 8 días).
  let t = Math.floor(from.getTime() / 60_000) * 60_000 + 60_000;
  for (let i = 0; i < 60 && partsOf(new Date(t)).minute !== mm; i++) t += 60_000;
  for (let i = 0; i < 24 * 8 + 2; i++, t += 3_600_000) {
    const p = partsOf(new Date(t));
    if (p.minute === mm && hours.includes(p.hour) && days.includes(p.weekday)) return new Date(t);
  }
  return null;
}

/** Horas máximas entre dos respaldos programados (para saber si el último está atrasado). */
export function expectedGapHours(schedule: BackupSchedule): number {
  if (schedule.mode === 'hours') return schedule.every_hours;
  if (schedule.mode === 'weekly') {
    const days = [...schedule.weekdays].sort();
    if (days.length <= 1) return 24 * 7;
    let maxGap = 0;
    for (let i = 0; i < days.length; i++) {
      const next = i + 1 < days.length ? days[i + 1] : days[0] + 7;
      maxGap = Math.max(maxGap, next - days[i]);
    }
    return maxGap * 24;
  }
  return 24;
}

const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/** Texto para la pantalla y los avisos: «diario a las 02:15», «cada 6 h (desde 02:15)», «lunes y jueves a las 02:15». */
export function describeSchedule(schedule: BackupSchedule): string {
  if (schedule.mode === 'hours') return `cada ${schedule.every_hours} h (desde las ${schedule.time})`;
  if (schedule.mode === 'weekly') {
    const names = [...schedule.weekdays].sort().map((d) => DAY_NAMES[d]);
    const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}` : names[0];
    return `${list} a las ${schedule.time}`;
  }
  return `diario a las ${schedule.time}`;
}

/** Cuántos respaldos se acumulan con la frecuencia y los días a conservar (para estimar espacio). */
export function backupsKept(schedule: BackupSchedule, keepDays: number): number {
  const perDay =
    schedule.mode === 'hours'
      ? 24 / schedule.every_hours
      : schedule.mode === 'weekly'
        ? schedule.weekdays.length / 7
        : 1;
  return Math.max(1, Math.ceil(perDay * keepDays));
}

export function readBackupSettings(homeDir: string, env: NodeJS.ProcessEnv = process.env): BackupSettings {
  const defaults = defaultBackupSettings(env);
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(homeDir, SETTINGS_FILE), 'utf8'));
    return { ...normalizeBackupSettings(raw, defaults), updated_at: raw.updated_at ?? null, updated_by: raw.updated_by ?? null };
  } catch {
    return defaults;
  }
}

export function writeBackupSettings(homeDir: string, settings: BackupSettings): void {
  fs.mkdirSync(homeDir, { recursive: true });
  const file = path.join(homeDir, SETTINGS_FILE);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2));
  fs.renameSync(tmp, file);
}
