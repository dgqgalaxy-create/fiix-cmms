import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlarmClock, Plus, ShoppingCart } from 'lucide-react';
import { getPurchasesForWorkOrder, isPurchaseLate, type WorkOrderPurchase } from '../../api/purchaseOrders';
import { getFeatures } from '../../api/features';
import { useSocketRefresh } from '../../hooks/useSocketRefresh';
import { formatDateOnly } from '../../utils/dateUtils';

const STATUS_TONE: Record<string, string> = {
  BORRADOR: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  APROBADA: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900',
  ENVIADA: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
  RECIBIDA: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900',
  CANCELADA: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900',
};

const poFolio = (folio: number) => `PO-${folio.toString().padStart(4, '0')}`;

/**
 * Compras ligadas a la orden: estado, fecha esperada, atraso y lo recibido por línea.
 * Con permiso de compras, «Solicitar compra» abre una compra nueva ya ligada a la orden.
 */
export function WorkOrderPurchasesSection({
  workOrderId,
  isOpen,
  canRequest,
}: {
  workOrderId: string;
  isOpen: boolean;
  canRequest: boolean;
}) {
  const navigate = useNavigate();
  const [state, setState] = useState<{ key: string; list: WorkOrderPurchase[] | null }>({ key: workOrderId, list: null });
  const [moduleOn, setModuleOn] = useState(true);
  const purchases = state.key === workOrderId ? state.list : null;

  const load = () =>
    getPurchasesForWorkOrder(workOrderId)
      .then((list) => setState({ key: workOrderId, list }))
      .catch(() => setState({ key: workOrderId, list: [] }));

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    getPurchasesForWorkOrder(workOrderId)
      .then((list) => { if (!cancelled) setState({ key: workOrderId, list }); })
      .catch(() => { if (!cancelled) setState({ key: workOrderId, list: [] }); });
    getFeatures().then((features) => { if (!cancelled) setModuleOn(features.purchases !== false); });
    return () => { cancelled = true; };
  }, [workOrderId, isOpen]);

  useSocketRefresh('refresh_purchase_orders', load, isOpen);

  if (!moduleOn || purchases === null) return null;
  if (purchases.length === 0 && !canRequest) return null;

  return (
    <section aria-labelledby={`wo-purchases-${workOrderId}`} className="rounded-2xl border border-teal-200 bg-teal-50/40 p-4 dark:border-teal-900/60 dark:bg-teal-950/20">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 id={`wo-purchases-${workOrderId}`} className="flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
          <ShoppingCart size={16} className="text-teal-600" aria-hidden />
          Compras de esta orden
        </h3>
        {canRequest && (
          <button
            type="button"
            onClick={() => navigate(`/purchase-orders?new=1&wo=${workOrderId}`)}
            className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-white px-2.5 py-1 text-xs font-semibold text-teal-700 hover:bg-teal-50 dark:border-teal-800 dark:bg-slate-900 dark:text-teal-300 dark:hover:bg-teal-950/40"
          >
            <Plus size={14} /> Solicitar compra
          </button>
        )}
      </div>

      {purchases.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Ninguna compra ligada. Si falta una refacción, solicítala aquí y te avisaremos cuando llegue.
        </p>
      ) : (
        <ul className="space-y-2">
          {purchases.map((po) => {
            const late = isPurchaseLate(po);
            return (
              <li key={po.id} className="rounded-xl border border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => navigate(`/purchase-orders?q=${poFolio(po.folio)}`)}
                    className="font-bold text-slate-800 hover:underline dark:text-slate-100"
                  >
                    {poFolio(po.folio)}
                  </button>
                  <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${STATUS_TONE[po.status] ?? STATUS_TONE.BORRADOR}`}>{po.status}</span>
                  {late && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                      <AlarmClock size={11} /> ATRASADA
                    </span>
                  )}
                  {po.vendor?.name && <span className="truncate text-slate-500 dark:text-slate-400">{po.vendor.name}</span>}
                  <span className="ml-auto text-slate-500 dark:text-slate-400">
                    {po.status === 'RECIBIDA' && po.received_at
                      ? `Recibida: ${formatDateOnly(po.received_at)}`
                      : po.expected_date
                        ? `Esperada: ${formatDateOnly(po.expected_date)}`
                        : 'Sin fecha esperada'}
                  </span>
                </div>
                <ul className="mt-1.5 space-y-0.5">
                  {po.items.map((line, index) => {
                    const received = line.received_quantity ?? 0;
                    const complete = received >= line.quantity;
                    return (
                      <li key={index} className="flex items-center justify-between gap-2 text-xs">
                        <span className="min-w-0 truncate text-slate-700 dark:text-slate-200">{line.item.name}</span>
                        <span className={`shrink-0 tabular-nums font-semibold ${complete ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-500 dark:text-slate-400'}`}>
                          {`${received} de ${line.quantity}${line.item.uom ? ` ${line.item.uom}` : ''}`}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
