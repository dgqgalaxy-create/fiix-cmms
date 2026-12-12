/**
 * Idioma regional de fechas según el idioma de la interfaz.
 *
 * En inglés se usa `en-GB`: nombres de mes en inglés, pero día antes que mes y reloj de
 * 24 h, igual que en español, para que una fecha corta no cambie de sentido al cambiar
 * de idioma (03/04 sigue siendo 3 de abril). Los números (1,234.5) se ven igual en ambos.
 */
import { enGB, es } from 'date-fns/locale';

export type UiLanguage = 'es' | 'en';

export function uiLanguage(): UiLanguage {
  if (typeof document !== 'undefined' && document.documentElement.lang === 'en') return 'en';
  if (typeof document !== 'undefined' && document.documentElement.lang === 'es') return 'es';
  try {
    if (localStorage.getItem('gtz_language') === 'en') return 'en';
  } catch { /* sin almacenamiento */ }
  return 'es';
}

/** Para `Intl` y `toLocale*String`. */
export function appLocale(): string {
  return uiLanguage() === 'en' ? 'en-GB' : 'es-MX';
}

/** Para `format(..., { locale })` de date-fns. */
export function dateFnsLocale() {
  return uiLanguage() === 'en' ? enGB : es;
}

/** Quita los «de» de los formatos de date-fns en inglés: "d 'de' MMMM" → "d MMMM". */
export function dateFnsPattern(pattern: string): string {
  return uiLanguage() === 'en' ? pattern.replace(/ 'de'/g, '') : pattern;
}
