import { plantDateParts, plantWallClockToDate } from './plantTimezone';

/**
 * Periodo del informe diario: de la hora de corte de AYER a la hora de corte del día del
 * informe (p. ej. 16/dic 7:00 → 17/dic 7:00), en hora de planta. Se divide en dos turnos
 * de 12 h: «día» (corte → corte + 12 h) y «noche» (corte + 12 h → corte del día siguiente).
 */

export const DEFAULT_DAILY_REPORT_CUTOFF = 7;

export interface DailyReportWindow {
  /** Día del informe (YYYY-MM-DD): el día en que termina el periodo. */
  date: string;
  cutoffHour: number;
  start: Date;
  /** Fin del turno de día e inicio del de noche. */
  mid: Date;
  end: Date;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Suma días a una fecha civil YYYY-MM-DD (sin husos: aritmética de calendario). */
export function addDaysToKey(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

export function isDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** Hora de corte válida (0–23); cualquier otro valor usa las 7:00. */
export function normalizeCutoffHour(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 23 ? n : DEFAULT_DAILY_REPORT_CUTOFF;
}

function wallClock(key: string, hour: number): Date {
  // La hora del turno de noche puede pasar de 23 (corte 14 → 26 h = 2:00 del día siguiente).
  const dayKey = hour >= 24 ? addDaysToKey(key, 1) : key;
  const [y, m, d] = dayKey.split('-').map(Number);
  const h = hour % 24;
  // Si la hora no existe (cambio de horario), se usa la siguiente.
  return plantWallClockToDate(y, m, d, h) ?? plantWallClockToDate(y, m, d, h + 1) ?? new Date(Date.UTC(y, m - 1, d, h));
}

/** Periodo del informe cuyo día es `date`. */
export function dailyReportWindow(date: string, cutoffHour: number): DailyReportWindow {
  const cutoff = normalizeCutoffHour(cutoffHour);
  const previous = addDaysToKey(date, -1);
  return {
    date,
    cutoffHour: cutoff,
    start: wallClock(previous, cutoff),
    mid: wallClock(previous, cutoff + 12),
    end: wallClock(date, cutoff),
  };
}

/**
 * Día del informe más reciente que ya cerró: antes de la hora de corte de hoy, el último
 * informe completo es el de ayer; a partir del corte, el de hoy.
 */
export function latestReportDate(now: Date, cutoffHour: number): string {
  const p = plantDateParts(now);
  const today = `${p.year}-${pad(p.month)}-${pad(p.day)}`;
  return p.hour >= normalizeCutoffHour(cutoffHour) ? today : addDaysToKey(today, -1);
}

/** Turno al que pertenece un instante dentro del periodo (o null si cae fuera). */
export function shiftOf(window: DailyReportWindow, at: Date | null | undefined): 'DIA' | 'NOCHE' | null {
  if (!at) return null;
  const t = at.getTime();
  if (t < window.start.getTime() || t >= window.end.getTime()) return null;
  return t < window.mid.getTime() ? 'DIA' : 'NOCHE';
}

/** Minutos de un intervalo [from, to) que caen dentro de [start, end). */
export function overlapMinutes(from: Date, to: Date | null, start: Date, end: Date, now: Date = new Date()): number {
  const a = Math.max(from.getTime(), start.getTime());
  const b = Math.min((to ?? now).getTime(), end.getTime(), now.getTime());
  return b > a ? Math.round((b - a) / 60_000) : 0;
}

/** Etiqueta «7:00–19:00» del turno. */
export function shiftLabel(cutoffHour: number, shift: 'DIA' | 'NOCHE'): string {
  const c = normalizeCutoffHour(cutoffHour);
  const from = shift === 'DIA' ? c : (c + 12) % 24;
  const to = (from + 12) % 24;
  return `${from}:00–${to}:00`;
}
