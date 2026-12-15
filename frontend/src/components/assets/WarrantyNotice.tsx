import { ShieldCheck, ShieldAlert } from 'lucide-react';
import { warrantyState } from '../../utils/warranty';
import { formatDateOnly } from '../../utils/dateUtils';

/**
 * Aviso de garantía vigente: antes de reparar, revisar con el proveedor si la cubre.
 * Con `showExpired` también muestra la garantía vencida (ficha del activo).
 */
export const WarrantyNotice = ({
  until,
  notes,
  showExpired = false,
  compact = false,
}: {
  until?: string | null;
  notes?: string | null;
  showExpired?: boolean;
  compact?: boolean;
}) => {
  const state = warrantyState(until);
  if (!state || (state.kind === 'expired' && !showExpired)) return null;
  const date = formatDateOnly(state.until);
  if (state.kind === 'expired') {
    return (
      <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
        <ShieldAlert size={16} aria-hidden className="mt-0.5 shrink-0 text-slate-400" />
        <span>{`Garantía vencida el ${date}.`}</span>
      </div>
    );
  }
  const soon = state.kind === 'soon';
  return (
    <div
      className={`flex items-start gap-2 rounded-xl border p-3 text-sm ${
        soon
          ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100'
          : 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-100'
      }`}
    >
      <ShieldCheck size={16} aria-hidden className={`mt-0.5 shrink-0 ${soon ? 'text-amber-600' : 'text-emerald-600'}`} />
      <div className="min-w-0">
        <p className="font-semibold">
          {state.days === 0
            ? `Equipo en garantía: vence hoy (${date}).`
            : state.days === 1
              ? `Equipo en garantía: vence mañana (${date}).`
              : soon
              ? `Equipo en garantía hasta el ${date} (quedan ${state.days} días).`
              : `Equipo en garantía hasta el ${date}.`}
        </p>
        {!compact && <p className="text-xs opacity-90">Antes de repararlo, revisa con el proveedor si la falla la cubre la garantía.</p>}
        {notes && <p className="mt-0.5 text-xs opacity-90 whitespace-pre-line">{notes}</p>}
      </div>
    </div>
  );
};
