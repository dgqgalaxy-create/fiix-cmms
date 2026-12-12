import type { BackupSchedule, BackupScheduleMode } from '../../api/backupSettings';
import { uiLanguage } from '../../i18n/locale';

/** Lunes primero, como en el calendario de planta. */
const WEEKDAY_CHIPS: { value: number; short: string; name: string }[] = [
  { value: 1, short: 'L', name: 'lunes' },
  { value: 2, short: 'M', name: 'martes' },
  { value: 3, short: 'M', name: 'miércoles' },
  { value: 4, short: 'J', name: 'jueves' },
  { value: 5, short: 'V', name: 'viernes' },
  { value: 6, short: 'S', name: 'sábado' },
  { value: 0, short: 'D', name: 'domingo' },
];

const WEEKDAY_CHIPS_EN: Record<number, { short: string; name: string }> = {
  1: { short: 'M', name: 'Monday' },
  2: { short: 'T', name: 'Tuesday' },
  3: { short: 'W', name: 'Wednesday' },
  4: { short: 'T', name: 'Thursday' },
  5: { short: 'F', name: 'Friday' },
  6: { short: 'S', name: 'Saturday' },
  0: { short: 'S', name: 'Sunday' },
};

const MODES: { value: BackupScheduleMode; label: string }[] = [
  { value: 'daily', label: 'Diario' },
  { value: 'hours', label: 'Cada N horas' },
  { value: 'weekly', label: 'Días de la semana' },
];

/**
 * Frecuencia programada (diario, cada N horas o días de la semana, hora de planta).
 * La usan el respaldo automático y la importación programada de Google Sheets.
 */
export function ScheduleEditor({
  schedule,
  onChange,
  allowedEveryHours,
  disabled = false,
}: {
  schedule: BackupSchedule;
  onChange: (next: BackupSchedule) => void;
  allowedEveryHours: number[];
  disabled?: boolean;
}) {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-1 rounded-2xl bg-slate-100 p-1 dark:bg-slate-800">
        {MODES.map((m) => (
          <button
            key={m.value}
            type="button"
            disabled={disabled}
            onClick={() => onChange({ ...schedule, mode: m.value })}
            className={`rounded-xl px-2 py-2 text-xs font-bold disabled:opacity-60 sm:text-sm ${
              schedule.mode === m.value
                ? 'bg-white text-emerald-700 shadow-sm dark:bg-slate-950 dark:text-emerald-400'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block text-sm">
          <span className="font-semibold text-slate-700 dark:text-slate-200">
            {schedule.mode === 'hours' ? 'Empezando a las' : 'Hora'}
          </span>
          <input
            type="time"
            value={schedule.time}
            disabled={disabled}
            onChange={(e) => e.target.value && onChange({ ...schedule, time: e.target.value })}
            className="mt-1 block rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 disabled:opacity-60 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"
          />
        </label>
        {schedule.mode === 'hours' && (
          <label className="block text-sm">
            <span className="font-semibold text-slate-700 dark:text-slate-200">Cada</span>
            <select
              value={schedule.every_hours}
              disabled={disabled}
              onChange={(e) => onChange({ ...schedule, every_hours: Number(e.target.value) })}
              className="mt-1 block rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 disabled:opacity-60 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"
            >
              {allowedEveryHours.map((h) => (
                <option key={h} value={h}>
                  {h} horas ({24 / h} al día)
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {schedule.mode === 'weekly' && (
        <div className="flex flex-wrap gap-1.5">
          {WEEKDAY_CHIPS.map((chip) => {
            const d = uiLanguage() === 'en' ? { ...chip, ...WEEKDAY_CHIPS_EN[chip.value] } : chip;
            const on = schedule.weekdays.includes(d.value);
            return (
              <button
                key={d.value}
                type="button"
                title={d.name}
                aria-label={d.name}
                aria-pressed={on}
                disabled={disabled}
                onClick={() =>
                  onChange({
                    ...schedule,
                    weekdays: on ? schedule.weekdays.filter((x) => x !== d.value) : [...schedule.weekdays, d.value].sort(),
                  })
                }
                className={`h-10 w-10 rounded-full text-sm font-black disabled:opacity-60 ${
                  on ? 'bg-emerald-600 text-white' : 'border border-slate-300 bg-white text-slate-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                {d.short}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
