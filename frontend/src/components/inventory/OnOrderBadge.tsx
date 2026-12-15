import { AlarmClock, Truck } from 'lucide-react';
import type { OnOrderEntry } from '../../api/purchaseOrders';
import { formatDateOnly } from '../../utils/dateUtils';

/**
 * «En camino»: lo pedido en compras aprobadas/enviadas y aún no recibido.
 * Rojo si alguna de esas compras ya debió llegar.
 */
export const OnOrderBadge = ({ entry, uom, compact = false }: { entry?: OnOrderEntry; uom?: string; compact?: boolean }) => {
  if (!entry || entry.quantity <= 0) return null;
  const folios = entry.orders.map((order) => `PO-${order.folio}`).join(', ');
  const tooltip = entry.late
    ? `Compra atrasada: ${folios}`
    : entry.next_expected_date
      ? `Llega: ${formatDateOnly(entry.next_expected_date)} · ${folios}`
      : folios;
  const tone = entry.late
    ? 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300'
    : 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300';
  return (
    <span
      title={tooltip}
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded border px-1 py-0.5 text-[10px] font-semibold ${tone}`}
    >
      {entry.late ? <AlarmClock size={11} /> : <Truck size={11} />}
      <span>{uom && !compact ? `En camino: ${entry.quantity} ${uom}` : `En camino: ${entry.quantity}`}</span>
      {entry.late && !compact && <span className="uppercase">Atrasada</span>}
    </span>
  );
};
