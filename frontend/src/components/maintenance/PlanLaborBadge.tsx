import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { updateMaintenancePlanEstimate, type MaintenancePlan, type PlanSizing } from '../../api/maintenance';
import { formatHours } from '../../utils/laborHours';

const META: Record<PlanSizing, { label: string; className: string }> = {
  ADECUADO: { label: 'Bien dimensionado', className: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' },
  SUBESTIMADO: { label: 'Tarda más', className: 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300' },
  SOBRESTIMADO: { label: 'Tarda menos', className: 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300' },
  SIN_DATOS: { label: 'Pocas OT cerradas', className: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400' },
  SIN_ESTIMACION: { label: 'Sin estimar', className: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400' },
};

/** Explicación en una frase del estado del plan. */
function planLaborExplanation(plan: MaintenancePlan): string {
  const labor = plan.labor;
  if (!labor) return '';
  const real = labor.avg_real_hours == null ? null : formatHours(labor.avg_real_hours);
  switch (labor.sizing) {
    case 'SUBESTIMADO':
    case 'SOBRESTIMADO':
    case 'ADECUADO':
      return `Sus últimas ${labor.samples} OT cerradas tardaron ${real} (mediana) contra ${formatHours(plan.estimated_hours)} estimadas.`;
    case 'SIN_DATOS':
      return `Se necesitan al menos 3 OT cerradas con tiempo registrado (tiene ${labor.samples}).`;
    default:
      return real ? `Sin estimación. Sus OT cerradas tardan ${real} (mediana).` : 'Sin estimación ni OT cerradas todavía.';
  }
}

export function PlanLaborBadge({
  plan,
  canManage,
  onChanged,
  compact = false,
}: {
  plan: MaintenancePlan;
  canManage: boolean;
  onChanged: () => void;
  compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const labor = plan.labor;
  const sizing: PlanSizing = labor?.sizing ?? (plan.estimated_hours ? 'SIN_DATOS' : 'SIN_ESTIMACION');
  const meta = META[sizing];
  const suggestion = labor?.suggested_hours ?? null;

  const apply = async (event: React.MouseEvent) => {
    event.stopPropagation();
    if (suggestion == null) return;
    setBusy(true);
    setError(null);
    try {
      await updateMaintenancePlanEstimate(plan.id, suggestion, true);
      onChanged();
    } catch (err) {
      setError((err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'No se pudo guardar.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={compact ? 'inline-flex flex-wrap items-center gap-1.5' : 'space-y-1'} title={planLaborExplanation(plan)}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-sm font-semibold tabular-nums text-slate-700 dark:text-slate-200">
          {plan.estimated_hours ? formatHours(plan.estimated_hours) : '—'}
        </span>
        <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${meta.className}`}>{meta.label}</span>
      </div>
      {canManage && suggestion != null && sizing !== 'ADECUADO' && sizing !== 'SIN_DATOS' && (
        <button
          type="button"
          onClick={(event) => void apply(event)}
          disabled={busy}
          className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-emerald-700 hover:underline disabled:opacity-60 dark:text-emerald-400"
          title="Cambia la estimación del plan y de sus OT pendientes"
        >
          {busy && <Loader2 size={12} className="animate-spin" />}
          Usar {formatHours(suggestion)}
        </button>
      )}
      {error && <p className="text-[11px] text-rose-600">{error}</p>}
    </div>
  );
}
