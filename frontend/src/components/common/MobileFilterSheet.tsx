import type { ReactNode } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';

/** Botón «Filtros» con el número de filtros activos (celular). */
export function MobileFiltersButton({
  count,
  onClick,
  open = false,
  showLabel = true,
}: {
  count: number;
  onClick: () => void;
  open?: boolean;
  showLabel?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      title="Filtros"
      aria-label="Filtros"
      className={`relative inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3 text-sm font-semibold transition-colors ${
        count > 0
          ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
          : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
      }`}
    >
      <SlidersHorizontal size={17} />
      {showLabel && <span>Filtros</span>}
      {count > 0 && (
        <span className="absolute -right-1.5 -top-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-600 px-1 text-[11px] font-bold text-white">
          {count}
        </span>
      )}
    </button>
  );
}

/** Hoja inferior con todos los filtros (celular). */
export function MobileFilterSheet({
  open,
  onClose,
  onClear,
  canClear,
  children,
  title = 'Filtros',
}: {
  open: boolean;
  onClose: () => void;
  onClear?: () => void;
  canClear?: boolean;
  children: ReactNode;
  title?: string;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[70] flex items-end bg-slate-950/50 print:hidden" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
        className="max-h-[85vh] w-full overflow-y-auto rounded-t-2xl bg-white p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl dark:bg-slate-900"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-700" />
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-800 dark:text-slate-100">{title}</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Cerrar">
            <X size={18} />
          </button>
        </div>
        <div className="flex flex-col gap-2.5 [&>*]:w-full [&>*]:max-w-none [&_input]:w-full [&_input]:max-w-none">
          {children}
        </div>
        <div className="mt-4 flex gap-2">
          {canClear && onClear && (
            <button type="button" onClick={onClear} className="flex-1 rounded-xl border border-rose-200 px-3 py-2.5 text-sm font-semibold text-rose-600 dark:border-rose-900 dark:text-rose-400">
              Limpiar
            </button>
          )}
          <button type="button" onClick={onClose} className="flex-[2] rounded-xl bg-emerald-600 px-3 py-2.5 text-sm font-semibold text-white">
            Ver resultados
          </button>
        </div>
      </div>
    </div>
  );
}
