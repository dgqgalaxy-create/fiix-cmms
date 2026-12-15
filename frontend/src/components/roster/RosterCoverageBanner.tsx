import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { getPlanningForecast } from '../../api/maintenance';
import type { PlanningDay } from '../../api/maintenance';
import { formatDayKey, localDayKey } from '../../utils/dayKey';
import { useSocketRefresh } from '../../hooks/useSocketRefresh';

const DAYS = 14;
const GAP_TEXT: Record<string, string> = {
  none: 'nadie programado',
  no_night: 'sin turno de noche',
  no_day: 'sin turno de día',
};

/**
 * Cobertura de los próximos 14 días: días (o turnos) en que nadie del equipo de mantenimiento
 * tiene turno. Los días que la planta normalmente descansa y los festivos no cuentan.
 */
export function RosterCoverageBanner() {
  const [gaps, setGaps] = useState<PlanningDay[] | null>(null);

  const load = () => {
    const from = new Date();
    const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + DAYS - 1);
    getPlanningForecast(localDayKey(from), localDayKey(to))
      .then((data) => setGaps(data.days.filter((day) => GAP_TEXT[day.coverage])))
      .catch(() => setGaps(null));
  };

  useEffect(load, []);
  useSocketRefresh(['refresh_roster', 'refresh_users'], load);

  if (gaps === null) return null;
  if (gaps.length === 0) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400 print:hidden">
        <CheckCircle2 size={14} /> Cobertura de los próximos 14 días: siempre hay alguien de turno.
      </p>
    );
  }
  return (
    <div role="status" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200 print:hidden">
      <p className="flex items-center gap-1.5 font-semibold">
        <AlertTriangle size={16} />
        {gaps.length === 1 ? 'Cobertura: 1 día de los próximos 14 sin técnico' : `Cobertura: ${gaps.length} días de los próximos 14 sin técnico`}
      </p>
      <ul className="mt-1 flex flex-wrap gap-1.5">
        {gaps.map((day) => (
          <li key={day.date} className="rounded-md border border-rose-200 bg-white px-2 py-0.5 text-xs dark:border-rose-900/60 dark:bg-slate-900">
            {`${formatDayKey(day.date, { weekday: true, year: false })} · ${GAP_TEXT[day.coverage]}`}
          </li>
        ))}
      </ul>
    </div>
  );
}
