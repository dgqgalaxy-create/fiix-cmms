import { useEffect, useState } from 'react';
import { Check, Loader2, Pencil, Timer, X } from 'lucide-react';
import { updateWorkOrderEstimate, type WorkOrder } from '../../api/workOrders';
import { efficiencyPct, estimateTone, formatHours, workOrderRealHours } from '../../utils/laborHours';

const TONE = {
  ok: { bar: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-400' },
  warn: { bar: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-400' },
  over: { bar: 'bg-rose-500', text: 'text-rose-700 dark:text-rose-400' },
  none: { bar: 'bg-slate-400', text: 'text-slate-600 dark:text-slate-300' },
};

/**
 * Horas estimadas contra reales de una OT. Administrador y Gestionador pueden
 * estimar o corregir; el técnico solo lo ve (le ayuda a saber cuánto se espera).
 */
export function WorkOrderEstimate({ workOrder, canEdit }: { workOrder: WorkOrder; canEdit: boolean }) {
  const [estimate, setEstimate] = useState<number | null>(workOrder.estimated_hours ?? null);
  const [syncedFrom, setSyncedFrom] = useState(workOrder.estimated_hours ?? null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Si la OT se actualiza (socket / otro usuario), refleja el valor del servidor.
  if ((workOrder.estimated_hours ?? null) !== syncedFrom) {
    setSyncedFrom(workOrder.estimated_hours ?? null);
    setEstimate(workOrder.estimated_hours ?? null);
  }

  // Reloj en vivo mientras la OT está en proceso.
  useEffect(() => {
    if (workOrder.status !== 'EN_PROCESO') return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [workOrder.status]);

  if (workOrder.status === 'ANULADO') return null;

  const real = workOrderRealHours(workOrder, now);
  const tone = estimateTone(estimate, real);
  const pct = estimate ? Math.min(100, (real / estimate) * 100) : 0;
  const finished = workOrder.status === 'FINALIZADO';
  const efficiency = finished ? efficiencyPct(estimate, real) : null;

  const startEdit = () => {
    setDraft(estimate == null ? '' : String(estimate));
    setError(null);
    setEditing(true);
  };

  const save = async () => {
    const text = draft.trim().replace(',', '.');
    const value = text === '' ? null : Number(text);
    if (value !== null && (!Number.isFinite(value) || value <= 0 || value > 1000)) {
      setError('Escribe horas entre 0.1 y 1000 (ej. 1.5), o déjalo vacío para quitar la estimación.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const response = await updateWorkOrderEstimate(workOrder.id, value);
      setEstimate(response.estimated_hours);
      setEditing(false);
    } catch (err) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'No se pudo guardar la estimación.');
    } finally {
      setSaving(false);
    }
  };

  let summary: string;
  if (estimate == null) summary = real > 0 ? `Sin estimación · lleva ${formatHours(real)}` : 'Sin estimación';
  else if (finished) {
    summary =
      efficiency == null
        ? `Estimado ${formatHours(estimate)} · sin tiempo registrado`
        : `Tardó ${formatHours(real)} de ${formatHours(estimate)} estimadas`;
  } else if (real === 0) summary = `Estimado ${formatHours(estimate)} · aún sin iniciar`;
  else if (real <= estimate) summary = `Lleva ${formatHours(real)} de ${formatHours(estimate)} · faltan ${formatHours(estimate - real)}`;
  else summary = `Lleva ${formatHours(real)}: ${formatHours(real - estimate)} más de lo estimado (${formatHours(estimate)})`;

  return (
    <div className="mb-4 rounded-xl border border-slate-100 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950" data-testid="wo-estimate">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-slate-400">
          <Timer size={14} /> Horas estimadas vs reales
        </span>
        {canEdit && !editing && (
          <button
            type="button"
            onClick={startEdit}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
          >
            <Pencil size={13} /> {estimate == null ? 'Estimar' : 'Cambiar'}
          </button>
        )}
      </div>

      {editing ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            autoFocus
            type="number"
            inputMode="decimal"
            min={0.1}
            max={1000}
            step={0.25}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void save();
              }
              if (event.key === 'Escape') {
                event.stopPropagation();
                setEditing(false);
              }
            }}
            placeholder="Horas, ej. 1.5"
            aria-label="Horas estimadas"
            className="w-32 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm outline-none focus:ring-2 focus:ring-emerald-500 dark:border-slate-700 dark:bg-slate-900"
          />
          <span className="text-[12px] text-slate-500">horas</span>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[12px] font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Guardar
          </button>
          <button
            type="button"
            onClick={() => setEditing(false)}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Cancelar"
          >
            <X size={14} />
          </button>
        </div>
      ) : (
        <>
          <p className={`mt-1 text-sm font-semibold ${TONE[tone].text}`}>{summary}</p>
          {estimate != null && (
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div className={`h-full rounded-full ${TONE[tone].bar}`} style={{ width: `${pct}%` }} />
            </div>
          )}
          {efficiency != null && (
            <p className="mt-1.5 text-[12px] text-slate-500">
              Eficiencia <b className={TONE[tone].text}>{efficiency} %</b>
              {' · '}100 % = tardó lo estimado; más de 100 % = terminó antes.
            </p>
          )}
        </>
      )}
      {error && <p className="mt-1.5 text-[12px] font-semibold text-rose-600">{error}</p>}
    </div>
  );
}
