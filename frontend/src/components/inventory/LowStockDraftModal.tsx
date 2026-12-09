import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, ShoppingCart } from 'lucide-react';
import { Modal } from '../ui/Modal';
import {
  createDraftsFromLowStock,
  previewDraftsFromLowStock,
  type LowStockDraftPlan,
  type LowStockDraftResult,
  type LowStockSkippedItem,
} from '../../api/purchaseOrders';
import { formatCurrency } from '../../utils/currency';
import { asApiError } from '../../utils/apiError';

type Props = {
  onClose: () => void;
  /** Ir a Órdenes de Compra después de crear los borradores. */
  onGoToPurchaseOrders: () => void;
};

const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ''));
const poFolio = (n: number) => `PO-${String(n).padStart(4, '0')}`;

const th = 'px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400';
const td = 'px-3 py-2 align-top text-sm text-slate-700 dark:text-slate-200';

function SkippedTable({ items, note }: { items: LowStockSkippedItem[]; note: (i: LowStockSkippedItem) => string }) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">
      {/* Celular: una tarjeta por repuesto */}
      <ul className="divide-y divide-slate-100 sm:hidden dark:divide-slate-800">
        {items.map((i) => (
          <li key={i.id} className="px-3 py-2">
            <div className="break-words text-sm font-medium text-slate-800 dark:text-slate-100">{i.name}</div>
            <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-slate-500">
              <span className="font-mono">{i.internal_code}</span>
              <span>Stock {qty(i.stock)} / mín. {qty(i.minimum_inventory)}</span>
              <span>{note(i)}</span>
            </div>
          </li>
        ))}
      </ul>
      <table className="hidden w-full table-fixed sm:table">
        <colgroup>
          <col className="w-28" />
          <col />
          <col className="w-32" />
          <col className="w-44" />
        </colgroup>
        <thead className="bg-slate-50 dark:bg-slate-800/60">
          <tr>
            <th className={th}>Código</th>
            <th className={th}>Repuesto</th>
            <th className={`${th} text-right`}>Stock / mín.</th>
            <th className={th}>Motivo</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {items.map((i) => (
            <tr key={i.id}>
              <td className={`${td} font-mono text-xs text-slate-500 [overflow-wrap:anywhere]`}>{i.internal_code}</td>
              <td className={`${td} break-words`}>{i.name}</td>
              <td className={`${td} whitespace-nowrap text-right`}>
                {qty(i.stock)} / {qty(i.minimum_inventory)} <span className="text-xs text-slate-400">{i.uom}</span>
              </td>
              <td className={`${td} text-xs text-slate-500`}>{note(i)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * «Crear borrador OC desde stock bajo»: muestra primero, ordenado por proveedor, qué se va
 * a pedir (cantidades y costos) y qué se omite; al confirmar crea los borradores.
 */
export function LowStockDraftModal({ onClose, onGoToPurchaseOrders }: Props) {
  const [plan, setPlan] = useState<LowStockDraftPlan | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [result, setResult] = useState<LowStockDraftResult | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const data = await previewDraftsFromLowStock();
        if (alive) setPlan(data);
      } catch (caught) {
        const error = asApiError(caught);
        if (alive) setLoadError(error.response?.data?.error || 'No se pudo preparar la lista de repuestos.');
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const handleCreate = async () => {
    setCreating(true);
    setCreateError(null);
    try {
      setResult(await createDraftsFromLowStock());
    } catch (caught) {
      const error = asApiError(caught);
      setCreateError(error.response?.data?.error || 'No se pudieron generar los borradores.');
    } finally {
      setCreating(false);
    }
  };

  const footer = result ? (
    <>
      <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-white dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">
        Cerrar
      </button>
      <button type="button" onClick={onGoToPurchaseOrders} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700">
        Ir a Órdenes de Compra
      </button>
    </>
  ) : (
    <>
      <button type="button" onClick={onClose} disabled={creating} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-white disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">
        Cancelar
      </button>
      <button
        type="button"
        onClick={() => void handleCreate()}
        disabled={!plan || plan.drafts.length === 0 || creating}
        className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
      >
        {creating && <Loader2 size={15} className="animate-spin" />}
        {plan && plan.drafts.length > 0
          ? `Crear ${plan.drafts.length} borrador${plan.drafts.length === 1 ? '' : 'es'}`
          : 'Crear borradores'}
      </button>
    </>
  );

  return (
    <Modal
      isOpen
      onClose={creating ? () => undefined : onClose}
      title={result ? 'Borradores creados' : 'Borrador de OC desde stock bajo'}
      description={result ? undefined : 'Revisa qué se va a pedir a cada proveedor antes de crear los borradores.'}
      icon={<ShoppingCart size={22} className="mt-0.5 text-emerald-600" />}
      size="xl"
      footer={footer}
    >
      {!plan && !loadError && (
        <div className="flex items-center justify-center gap-2 py-10 text-slate-500">
          <Loader2 size={18} className="animate-spin text-emerald-600" /> Preparando la lista…
        </div>
      )}

      {loadError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">{loadError}</div>
      )}

      {result && (
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
            <CheckCircle2 size={20} className="mt-0.5 shrink-0" />
            <div>
              Se crearon <b>{result.summary.drafts}</b> borrador{result.summary.drafts === 1 ? '' : 'es'} con{' '}
              <b>{result.summary.items_included}</b> repuesto{result.summary.items_included === 1 ? '' : 's'}. Quedan en estado
              Borrador para que los revises y apruebes en Órdenes de Compra.
            </div>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
            <table className="w-full min-w-[480px]">
              <thead className="bg-slate-50 dark:bg-slate-800/60">
                <tr>
                  <th className={th}>Folio</th>
                  <th className={th}>Proveedor</th>
                  <th className={`${th} text-right`}>Repuestos</th>
                  <th className={`${th} text-right`}>Importe estimado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {result.created.map((po) => (
                  <tr key={po.id}>
                    <td className={`${td} whitespace-nowrap font-mono font-semibold`}>{poFolio(po.folio)}</td>
                    <td className={td}>{po.vendor?.name || 'Proveedor'}</td>
                    <td className={`${td} text-right`}>{po.items?.length ?? 0}</td>
                    <td className={`${td} whitespace-nowrap text-right`}>
                      {formatCurrency((po.items || []).reduce((sum, l) => sum + Number(l.quantity) * Number(l.unit_cost || 0), 0))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {plan && !result && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              ['Borradores', String(plan.summary.drafts)],
              ['Repuestos a pedir', String(plan.summary.items_included)],
              ['Omitidos', String(plan.summary.items_skipped)],
              ['Importe estimado', formatCurrency(plan.summary.total)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</div>
                <div className="text-lg font-bold text-slate-900 dark:text-slate-100">{value}</div>
              </div>
            ))}
          </div>

          {plan.drafts.length === 0 && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertTriangle size={18} className="mt-0.5 shrink-0" />
              {plan.summary.critical === 0
                ? 'No hay repuestos con stock bajo.'
                : 'No hay nada que pedir: los repuestos en stock bajo no tienen proveedor o ya están en una OC abierta (ver abajo).'}
            </div>
          )}

          {plan.drafts.map((draft) => (
            <section key={draft.vendor.id} className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">
              <header className="flex flex-wrap items-baseline justify-between gap-2 bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
                <h3 className="font-bold text-slate-900 dark:text-slate-100">{draft.vendor.name}</h3>
                <span className="text-sm text-slate-500">
                  {draft.lines.length} repuesto{draft.lines.length === 1 ? '' : 's'} ·{' '}
                  <b className="text-slate-800 dark:text-slate-200">{formatCurrency(draft.total)}</b>
                </span>
              </header>
              <ul className="divide-y divide-slate-100 sm:hidden dark:divide-slate-800">
                {draft.lines.map((line) => (
                  <li key={line.item_id} className="px-3 py-2">
                    <div className="break-words text-sm font-medium text-slate-800 dark:text-slate-100">{line.name}</div>
                    <div className="mt-0.5 flex flex-wrap items-baseline gap-x-3 text-xs text-slate-500">
                      <span className="font-mono">{line.internal_code}</span>
                      <span className="text-rose-600 dark:text-rose-400">Stock {qty(line.stock)} / mín. {qty(line.minimum_inventory)}</span>
                    </div>
                    <div className="mt-1 flex items-baseline justify-between gap-2 text-sm">
                      <span>
                        Pedir <b>{qty(line.quantity)}</b> <span className="text-xs text-slate-400">{line.uom}</span>
                        {' × '}
                        {line.unit_cost > 0 ? formatCurrency(line.unit_cost) : <span className="text-xs text-amber-600">sin costo</span>}
                      </span>
                      <span className="font-semibold text-slate-800 dark:text-slate-100">{formatCurrency(line.line_total)}</span>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="hidden sm:block">
                <table className="w-full table-fixed">
                  <colgroup>
                    <col className="w-28" />
                    <col />
                    <col className="w-24" />
                    <col className="w-28" />
                    <col className="w-28" />
                    <col className="w-28" />
                  </colgroup>
                  <thead className="border-b border-slate-100 dark:border-slate-800">
                    <tr>
                      <th className={th}>Código</th>
                      <th className={th}>Repuesto</th>
                      <th className={`${th} text-right`}>Stock / mín.</th>
                      <th className={`${th} text-right`}>Pedir</th>
                      <th className={`${th} text-right`}>Costo unit.</th>
                      <th className={`${th} text-right`}>Importe</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {draft.lines.map((line) => (
                      <tr key={line.item_id}>
                        <td className={`${td} font-mono text-xs text-slate-500 [overflow-wrap:anywhere]`}>{line.internal_code}</td>
                        <td className={`${td} break-words`}>{line.name}</td>
                        <td className={`${td} whitespace-nowrap text-right text-rose-600 dark:text-rose-400`}>
                          {qty(line.stock)} / {qty(line.minimum_inventory)}
                        </td>
                        <td className={`${td} whitespace-nowrap text-right font-semibold`}>
                          {qty(line.quantity)} <span className="text-xs font-normal text-slate-400">{line.uom}</span>
                        </td>
                        <td className={`${td} whitespace-nowrap text-right`}>
                          {line.unit_cost > 0 ? formatCurrency(line.unit_cost) : <span className="text-xs text-amber-600">Sin costo</span>}
                        </td>
                        <td className={`${td} whitespace-nowrap text-right`}>{formatCurrency(line.line_total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}

          {plan.skipped_no_vendor.length > 0 && (
            <section className="space-y-2">
              <h3 className="flex items-center gap-2 text-sm font-bold text-amber-700 dark:text-amber-300">
                <AlertTriangle size={16} /> Se omiten {plan.skipped_no_vendor.length} sin proveedor
              </h3>
              <p className="text-xs text-slate-500">Asígnales un proveedor en su ficha y vuelve a generar el borrador.</p>
              <SkippedTable items={plan.skipped_no_vendor} note={() => 'Sin proveedor asignado'} />
            </section>
          )}

          {plan.skipped_already_on_po.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200">
                Se omiten {plan.skipped_already_on_po.length} que ya están en una OC abierta
              </h3>
              <SkippedTable
                items={plan.skipped_already_on_po}
                note={(i) => `En ${(i.open_po_folios || []).map(poFolio).join(', ') || 'OC abierta'}`}
              />
            </section>
          )}

          {createError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">{createError}</div>
          )}
        </div>
      )}
    </Modal>
  );
}
