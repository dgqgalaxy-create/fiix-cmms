import { AlertTriangle, CheckCircle2, Package, Truck, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { PartsNeed } from '../../api/maintenance';
import { formatDayKey } from '../../utils/dayKey';
import { formatWorkOrderFolio } from '../../utils/folio';

const qty = (n: number) => String(Math.round(n * 100) / 100);

/**
 * Repuestos que piden los preventivos de los próximos 7 días (órdenes de plan abiertas
 * y preventivos que se van a generar) contra el stock actual.
 */
export function PlanPartsPanel({ items, loading, onClose }: { items: PartsNeed[]; loading: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const short = items.filter((item) => item.missing > 0);
  const enough = items.filter((item) => item.missing <= 0);

  return (
    <section
      aria-label="Repuestos para los preventivos de los próximos 7 días"
      className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4 dark:border-slate-700 dark:bg-slate-900"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm sm:text-base font-bold text-slate-800 dark:text-slate-100">
            <Package size={18} className="text-blue-600 dark:text-blue-400" />
            Repuestos para los preventivos de los próximos 7 días
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Suma lo que piden las órdenes de plan abiertas (menos lo ya surtido) y los preventivos que se van a generar, contra el stock actual.
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800">
          <X size={18} />
        </button>
      </div>

      {loading ? (
        <p className="mt-3 text-sm text-slate-500">Calculando…</p>
      ) : items.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">Los preventivos de los próximos 7 días no piden repuestos.</p>
      ) : (
        <div className="mt-3 space-y-2">
          {short.length === 0 && (
            <p className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 size={16} /> El stock alcanza para todos.
            </p>
          )}
          {[...short, ...enough].map((item) => {
            const isShort = item.missing > 0;
            const uom = item.uom ? ` ${item.uom}` : '';
            return (
              <div
                key={item.item_id}
                className={`rounded-lg border p-2.5 text-sm ${
                  isShort
                    ? 'border-rose-200 bg-rose-50 dark:border-rose-900/60 dark:bg-rose-950/30'
                    : 'border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/40'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => navigate(`/inventory?q=${encodeURIComponent(item.code || item.name)}`)}
                    className="min-w-0 text-left font-semibold text-slate-800 hover:underline dark:text-slate-100"
                    title="Ver en Inventario"
                  >
                    {isShort && <AlertTriangle size={14} className="mr-1 inline text-rose-600" />}
                    {item.code ? `${item.code} · ${item.name}` : item.name}
                  </button>
                  <span className={`text-xs font-bold ${isShort ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-400'}`}>
                    {isShort ? `Faltan ${qty(item.missing)}${uom}` : 'Alcanza'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                  {`Se necesitan ${qty(item.required)}${uom} · hay ${qty(item.stock)}${uom}`}
                </p>
                {item.on_order > 0 && (
                  <p className="mt-0.5 flex items-center gap-1 text-xs text-sky-700 dark:text-sky-300">
                    <Truck size={12} />
                    {item.missing_after_orders > 0
                      ? `En camino ${qty(item.on_order)}${uom}; aun así faltan ${qty(item.missing_after_orders)}${uom}.`
                      : `En camino ${qty(item.on_order)}${uom}; con eso alcanza.`}
                  </p>
                )}
                <ul className="mt-1.5 flex flex-wrap gap-1.5">
                  {item.uses.map((use, index) => (
                    <li
                      key={`${use.plan_id}-${use.date}-${index}`}
                      className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                    >
                      {use.folio != null
                        ? `${formatWorkOrderFolio(use.folio)} · ${use.plan_title} · ${qty(use.quantity)}${uom}`
                        : `${formatDayKey(use.date, { weekday: true, year: false })} · ${use.plan_title} · ${qty(use.quantity)}${uom}`}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
