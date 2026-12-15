import { useEffect, useMemo, useState } from 'react';
import { getWorkOrderById, getWorkOrdersPage } from '../../api/workOrders';
import { SearchableSelect } from '../ui/SearchableSelect';

type Option = { id: string; folio: number; title: string };

const label = (order: Option) => `FOL-${order.folio.toString().padStart(4, '0')} · ${order.title}`;

/**
 * Selector opcional de la orden de trabajo que espera una compra.
 * Lista las órdenes abiertas; si la elegida ya no está abierta, la agrega para no perderla.
 */
export const WorkOrderPicker = ({
  value,
  onChange,
  disabled,
  inputClassName,
}: {
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  inputClassName?: string;
}) => {
  const [orders, setOrders] = useState<Option[]>([]);
  const [extra, setExtra] = useState<Option | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getWorkOrdersPage({ openOnly: true, limit: 200, sort: 'newest' })
      .then((res) => {
        if (cancelled) return;
        setOrders(res.data.map((wo) => ({ id: wo.id, folio: wo.folio, title: wo.title })));
        setLoaded(true);
      })
      .catch(() => {
        /* sin lista: el selector queda vacío y la compra se guarda sin orden */
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const missing = Boolean(value) && loaded && !orders.some((order) => order.id === value) && extra?.id !== value;
  useEffect(() => {
    if (!missing) return;
    let cancelled = false;
    getWorkOrderById(value)
      .then((wo) => {
        if (!cancelled) setExtra({ id: wo.id, folio: wo.folio, title: wo.title });
      })
      .catch(() => {
        /* orden borrada: no se muestra */
      });
    return () => {
      cancelled = true;
    };
  }, [missing, value]);

  const options = useMemo(() => {
    const list = extra && !orders.some((order) => order.id === extra.id) ? [extra, ...orders] : orders;
    return list.map((order) => ({ value: order.id, label: label(order) }));
  }, [orders, extra]);

  return (
    <SearchableSelect
      value={value}
      onChange={onChange}
      options={options}
      disabled={disabled}
      allowEmpty
      emptyLabel="Sin orden de trabajo"
      placeholder="Buscar folio u orden…"
      inputClassName={inputClassName}
    />
  );
};
