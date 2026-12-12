import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CalendarClock, CheckCircle2, Clock, MinusCircle, XCircle } from 'lucide-react';
import { describeSchedule, type BackupSchedule } from '../../api/backupSettings';
import {
  getSheetsSchedule,
  saveSheetsSchedule,
  type SheetsImportLastRun,
  type SheetsSchedulePayload,
} from '../../api/sheetsSchedule';
import { formatDateTime } from '../../utils/dateUtils';
import { apiErrorText } from '../../utils/apiError';
import { notify } from '../../utils/feedback';
import { ScheduleEditor } from './ScheduleEditor';

type Draft = {
  enabled: boolean;
  schedule: BackupSchedule;
  use_google_drive: boolean;
  skip_assets: boolean;
  notify_success: boolean;
};

const draftFrom = (p: SheetsSchedulePayload): Draft => ({
  enabled: p.settings.enabled,
  schedule: { ...p.settings.schedule, weekdays: [...p.settings.schedule.weekdays] },
  use_google_drive: p.settings.use_google_drive,
  skip_assets: p.settings.skip_assets,
  notify_success: p.settings.notify_success,
});

const sameDraft = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);

function LastRun({ run }: { run: SheetsImportLastRun }) {
  const icon =
    run.status === 'ok' ? (
      <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-600" />
    ) : run.status === 'skipped' ? (
      <MinusCircle size={16} className="mt-0.5 shrink-0 text-amber-600" />
    ) : (
      <XCircle size={16} className="mt-0.5 shrink-0 text-red-600" />
    );
  const title = run.status === 'ok' ? 'Terminó bien' : run.status === 'skipped' ? 'No corrió' : 'Falló';
  return (
    <div className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300">
      {icon}
      <p className="min-w-0">
        <span className="font-bold text-slate-800 dark:text-slate-100">Última importación automática: </span>
        {`${formatDateTime(run.at)} · `}
        <span className="font-semibold">{title}</span>
        <span className="mt-0.5 block break-words text-slate-500 dark:text-slate-400">{run.message}</span>
      </p>
    </div>
  );
}

/**
 * Importación automática de Google Sheets: frecuencia, hora y las mismas opciones del botón manual.
 * Vive dentro de la tarjeta «Importar ahora desde Google Sheets» de Opciones de Desarrollador.
 */
export function SheetsSchedulePanel({ password, disabled = false }: { password: string; disabled?: boolean }) {
  const [data, setData] = useState<SheetsSchedulePayload | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!password) return;
    try {
      const payload = await getSheetsSchedule(password);
      setData(payload);
      setDraft(draftFrom(payload));
      setLoadError(null);
    } catch (e) {
      setLoadError(apiErrorText(e, 'No se pudo leer la importación automática.'));
    }
  }, [password]);

  useEffect(() => {
    const id = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(id);
  }, [load]);

  if (loadError) {
    return (
      <div className="mt-6 border-t border-slate-100 pt-5 text-sm text-red-600 dark:border-slate-800">
        {loadError}{' '}
        <button type="button" onClick={() => void load()} className="font-bold underline">
          Reintentar
        </button>
      </div>
    );
  }
  if (!data || !draft) return null;

  const dirty = !sameDraft(draft, draftFrom(data));
  const weeklyEmpty = draft.schedule.mode === 'weekly' && draft.schedule.weekdays.length === 0;
  const busy = disabled || saving;

  const save = async () => {
    setSaving(true);
    try {
      const payload = await saveSheetsSchedule(draft, password);
      setData(payload);
      setDraft(draftFrom(payload));
      notify(
        payload.settings.enabled
          ? `Importación automática guardada: ${describeSchedule(payload.settings.schedule)}.`
          : 'Importación automática desactivada.',
        'success'
      );
    } catch (e) {
      notify(apiErrorText(e, 'No se pudo guardar la importación automática.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const checkbox = (
    key: 'use_google_drive' | 'skip_assets' | 'notify_success',
    title: string,
    hint: string,
    extraDisabled = false
  ) => (
    <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300">
      <input
        type="checkbox"
        className="mt-1 h-4 w-4 rounded border-slate-300 dark:border-slate-600"
        checked={draft[key]}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })}
        disabled={busy || extraDisabled}
      />
      <span>
        <span className="font-bold text-slate-900 dark:text-white">{title}</span>
        <span className="mt-0.5 block text-xs text-slate-600 dark:text-slate-300">{hint}</span>
      </span>
    </label>
  );

  return (
    <div className="mt-6 space-y-4 border-t border-slate-100 pt-5 dark:border-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
            <CalendarClock size={20} />
          </div>
          <h4 className="text-base font-black text-slate-900 dark:text-white">Importación automática</h4>
        </div>
        <label className="flex shrink-0 cursor-pointer items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200">
          <input
            type="checkbox"
            role="switch"
            aria-label="Activar importación automática"
            className="peer sr-only"
            checked={draft.enabled}
            onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
            disabled={busy}
          />
          <span
            aria-hidden="true"
            className={`relative h-6 w-11 rounded-full transition peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-500 ${
              draft.enabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-600'
            }`}
          >
            <span
              className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${draft.enabled ? 'left-[22px]' : 'left-0.5'}`}
            />
          </span>
          {draft.enabled ? 'Activada' : 'Desactivada'}
        </label>
      </div>
      <p className="text-xs leading-5 text-slate-600 dark:text-slate-300">
        Importa los Sheets solo, con la frecuencia y las opciones que elijas. Si falla, se avisa a los
        Administradores en la campana y en el celular.
      </p>

      {draft.enabled && (
        <div className="space-y-4">
          <ScheduleEditor
            schedule={draft.schedule}
            onChange={(schedule) => setDraft({ ...draft, schedule })}
            allowedEveryHours={data.allowed_every_hours}
            disabled={busy}
          />
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Se importará <strong>{describeSchedule(draft.schedule)}</strong>{` (hora de planta, ${data.timezone}).`}
          </p>
          <div className="space-y-2">
            {checkbox(
              'use_google_drive',
              'Fotos desde Google Drive',
              data.drive_configured
                ? 'Descarga las fotos de las carpetas públicas de Drive.'
                : 'La key de Drive no está configurada en el servidor: se importará sin fotos de Drive.',
              !data.drive_configured
            )}
            {checkbox(
              'skip_assets',
              'Dejar activos intactos',
              'No crea ni actualiza activos desde los ítems de inventario (categoría Activo/Activos).'
            )}
            {checkbox(
              'notify_success',
              'Avisarme también cuando termine bien',
              'Los errores siempre se avisan. Con esto, también llega un aviso con el resumen de cada importación.'
            )}
          </div>
          <div className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span>
              {`Mientras se importa, la app queda en solo lectura (nadie puede guardar cambios) y el respaldo automático no corre. Elige una hora de poco uso, lejos del respaldo (${describeSchedule(data.backup_schedule)}).`}
            </span>
          </div>
        </div>
      )}

      {data.backup_clash && !dirty && (
        <p className="flex items-start gap-2 text-xs font-semibold text-red-700 dark:text-red-300">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          {`La importación cae a menos de 45 minutos del respaldo automático (${describeSchedule(data.backup_schedule)}): ese respaldo se puede saltar. Cambia la hora de alguno de los dos.`}
        </p>
      )}

      {data.settings.enabled && data.next_run && !dirty && (
        <p className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          <Clock size={16} className="shrink-0 text-emerald-600" />
          <span>
            <span className="font-bold text-slate-800 dark:text-slate-100">Próxima importación automática: </span>
            {formatDateTime(data.next_run)}
          </span>
        </p>
      )}
      {data.settings.last_run && <LastRun run={data.settings.last_run} />}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy || !dirty || (draft.enabled && weeklyEmpty)}
          className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
        >
          {saving ? 'Guardando…' : 'Guardar importación automática'}
        </button>
        {dirty && <span className="text-xs font-semibold text-amber-700 dark:text-amber-300">Cambios sin guardar</span>}
        {draft.enabled && weeklyEmpty && (
          <span className="text-xs font-semibold text-red-600">Elige al menos un día de la semana.</span>
        )}
      </div>
    </div>
  );
}
