import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Repeat } from 'lucide-react';
import { getRecentAssetFailures, type RecentFailures } from '../../api/failureInsights';
import { formatWorkOrderFolio } from '../../utils/folio';
import { formatDate } from '../../utils/dateUtils';

/**
 * Aviso de falla repetida: correctivos del mismo equipo en los últimos 30 días.
 * No se muestra si no hay ninguno. `newTab` abre las órdenes en otra pestaña
 * (desde el formulario de alta, para no perder lo capturado).
 */
export function RepeatFailureNotice({ assetId, excludeId, newTab = false, compact = false }: {
  assetId: string | null | undefined;
  excludeId?: string;
  newTab?: boolean;
  compact?: boolean;
}) {
  const key = assetId ? `${assetId}|${excludeId ?? ''}` : '';
  const [result, setResult] = useState<{ key: string; data: RecentFailures } | null>(null);

  useEffect(() => {
    if (!key || !assetId) return;
    let cancelled = false;
    getRecentAssetFailures(assetId, excludeId)
      .then((data) => { if (!cancelled) setResult({ key, data }); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [key, assetId, excludeId]);

  const data = result && result.key === key ? result.data : null;
  if (!assetId || !data || data.count === 0) return null;

  const strong = data.count >= 2;
  const headline = data.count === 1
    ? `Este equipo tuvo 1 correctivo en los últimos ${data.days} días.`
    : `Este equipo tuvo ${data.count} correctivos en los últimos ${data.days} días.`;

  return (
    <div
      role="status"
      className={`rounded-xl border p-3 text-sm ${strong
        ? 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-100'
        : 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100'}`}
    >
      <p className="flex items-center gap-2 font-semibold">
        <Repeat size={15} aria-hidden className={strong ? 'text-rose-600' : 'text-amber-600'} />
        {headline}
      </p>
      {!compact && (
        <p className="mt-0.5 text-xs opacity-80">
          {strong ? 'Falla repetida: revisa la causa raíz antes de repetir la misma reparación.' : 'Revisa si es la misma falla.'}
        </p>
      )}
      <ul className="mt-2 space-y-1">
        {data.orders.map((order) => {
          const text = `${formatWorkOrderFolio(order.folio)} · ${formatDate(order.created_at)} · ${order.title}`;
          return (
            <li key={order.id} className="truncate text-xs">
              {newTab ? (
                <a href={`/dashboard?wo=${order.id}`} target="_blank" rel="noopener noreferrer" className="font-medium underline decoration-dotted underline-offset-2 hover:opacity-80">{text}</a>
              ) : (
                <Link to={`/dashboard?wo=${order.id}`} className="font-medium underline decoration-dotted underline-offset-2 hover:opacity-80">{text}</Link>
              )}
              {order.failure_problem?.name && <span className="opacity-75">{` — ${order.failure_problem.name}`}</span>}
            </li>
          );
        })}
      </ul>
      {data.count > data.orders.length && (
        <p className="mt-1 text-[11px] opacity-75">{`Y ${data.count - data.orders.length} más.`}</p>
      )}
    </div>
  );
}
