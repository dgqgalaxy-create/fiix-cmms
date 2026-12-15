import { appLocale } from '../i18n/locale';

/** Día AAAA-MM-DD (día de planta) como fecha corta, sin que la zona horaria mueva el día. */
export function formatDayKey(key: string, options: { weekday?: boolean; year?: boolean } = {}): string {
  const date = new Date(`${key}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return key;
  return new Intl.DateTimeFormat(appLocale(), {
    timeZone: 'UTC',
    day: '2-digit',
    month: '2-digit',
    ...(options.year === false ? {} : { year: 'numeric' }),
    ...(options.weekday ? { weekday: 'short' } : {}),
  }).format(date);
}

/** Clave AAAA-MM-DD de una fecha local del navegador (para el calendario). */
export function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
