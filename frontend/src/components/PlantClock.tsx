import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { formatDate, getDateTimePreferences } from '../utils/dateUtils';
import { appLocale } from '../i18n/locale';

/** Zona de planta por defecto (la preferencia configurada manda). */
export const PLANT_TZ = 'America/Mexico_City';

/**
 * Reloj de la hora que usa la aplicación. Respeta la zona horaria de
 * Configuración → Fecha y hora y siempre muestra hora:minutos con a.m./p.m.
 */
export function PlantClock({
  className = '',
  withIcon = true,
  hideLabel = false,
}: {
  className?: string;
  withIcon?: boolean;
  hideLabel?: boolean;
}) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 5000);
    return () => window.clearInterval(id);
  }, []);

  const prefs = getDateTimePreferences();
  const timeZone = prefs.time_zone || PLANT_TZ;

  // Reloj compacto: horas y minutos con a.m./p.m. (sin segundos).
  const clockFormat: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit', hour12: true };
  let time: string;
  try {
    time = new Intl.DateTimeFormat(appLocale(), { ...clockFormat, timeZone }).format(now);
  } catch {
    time = new Intl.DateTimeFormat(appLocale(), clockFormat).format(now);
  }

  const date = formatDate(now);

  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap tabular-nums ${className}`}
      title={`Hora de planta · ${date} (${timeZone})`}
      aria-label={`Hora de planta: ${time}`}
    >
      {withIcon && <Clock size={12} className="shrink-0 opacity-80" aria-hidden="true" />}
      <span>{time}</span>
      {!hideLabel && <span className="text-[10px] font-semibold uppercase tracking-wide opacity-70">Planta</span>}
    </span>
  );
}
