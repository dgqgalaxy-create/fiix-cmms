import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CheckCircle2, Copy, Loader2, RefreshCw, Scale, ShieldCheck, Trash2, Wrench } from 'lucide-react';
import {
  getInventoryReview,
  recalcInventoryStock,
  removeDuplicateMovements,
  ORIGIN_LABELS,
  type InventoryReview,
  type ReviewMovement,
} from '../api/inventoryReview';
import { Button, PageHeader } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useSocketRefresh } from '../hooks/useSocketRefresh';
import { confirmAction, notify } from '../utils/feedback';
import { asApiError } from '../utils/apiError';
import { formatDateTime } from '../utils/dateUtils';

const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
const signed = (n: number) => (n > 0 ? `+${qty(n)}` : qty(n));

function Section({
  icon,
  title,
  count,
  help,
  actions,
  children,
}: {
  icon: ReactNode;
  title: string;
  count: number;
  help: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-col gap-3 border-b border-slate-100 p-5 sm:flex-row sm:items-start sm:justify-between dark:border-slate-800">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            {icon}
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-800 dark:text-slate-100">
              {title}{' '}
              <span
                className={`ml-1 rounded-full px-2 py-0.5 text-xs font-bold ${
                  count > 0
                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                    : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                }`}
              >
                {count}
              </span>
            </h2>
            <p className="mt-1 max-w-3xl text-sm text-slate-500 dark:text-slate-400">{help}</p>
          </div>
        </div>
        {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
      </div>
      <div className="overflow-x-auto">
        {count === 0 ? (
          <p className="flex items-center gap-2 p-5 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 size={16} /> Todo en orden.
          </p>
        ) : (
          children
        )}
      </div>
    </section>
  );
}

const th = 'px-4 py-2 text-left text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400';
const td = 'px-4 py-2 align-top text-sm text-slate-700 dark:text-slate-200';

function MovementCell({ m }: { m: ReviewMovement }) {
  return (
    <div>
      <span className={`font-bold ${m.amount < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
        {signed(m.amount)}
      </span>{' '}
      <span>{m.reason || 'Sin motivo'}</span>
      <div className="text-[11px] text-slate-500 dark:text-slate-400">
        {formatDateTime(m.created_at)} · {m.user_name} · {ORIGIN_LABELS[m.origin]}
      </div>
    </div>
  );
}

export const InventoryReviewPage = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMINISTRADOR';
  const [review, setReview] = useState<InventoryReview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const apply = useCallback((data: InventoryReview) => {
    setReview(data);
    setError('');
    // Preselecciona las copias de importaciones antiguas (son seguras de quitar).
    setSelected(new Set(data.legacy_copies.filter((r) => r.copy.removable).map((r) => r.copy.id)));
  }, []);
  const fail = useCallback((caught: unknown) => {
    setError(asApiError(caught).response?.data?.error || 'No se pudo generar la revisión de inventario');
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      apply(await getInventoryReview());
    } catch (caught) {
      fail(caught);
    } finally {
      setLoading(false);
    }
  }, [apply, fail]);

  useEffect(() => {
    let alive = true;
    getInventoryReview()
      .then((data) => alive && apply(data))
      .catch((caught) => alive && fail(caught))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [apply, fail]);
  useSocketRefresh('refresh_inventory', () => {
    if (!busy) void load();
  });

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const totalIssues = useMemo(
    () => (review ? review.stock_mismatches.length + review.legacy_copies.length + review.double_captures.length : 0),
    [review]
  );

  // Si la suma de movimientos da negativa faltan entradas por registrar: eso se resuelve con un
  // conteo físico, no copiando un stock negativo.
  const fixable = useMemo(() => (review ? review.stock_mismatches.filter((m) => m.ledger >= 0) : []), [review]);

  const fixStock = async () => {
    if (!review || fixable.length === 0) return;
    const skipped = review.stock_mismatches.length - fixable.length;
    const ok = await confirmAction({
      title: 'Corregir stock',
      message:
        `Se dejará el stock de ${fixable.length} repuesto(s) igual a la suma de sus movimientos. Queda registrado en la auditoría.` +
        (skipped > 0 ? ` ${skipped} repuesto(s) con suma negativa no se tocan: necesitan un conteo físico.` : ''),
      confirmLabel: 'Corregir stock',
      tone: 'default',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await recalcInventoryStock(fixable.map((m) => m.code));
      notify(`Stock corregido en ${res.fixed} repuesto(s).`, 'success');
      await load();
    } catch (caught) {
      notify(asApiError(caught).response?.data?.error || 'No se pudo corregir el stock', 'error');
    } finally {
      setBusy(false);
    }
  };

  const removeSelected = async () => {
    const ids = [...selected];
    if (ids.length === 0) return;
    const ok = await confirmAction({
      title: 'Eliminar movimientos repetidos',
      message: `Se eliminarán ${ids.length} movimiento(s) y se recalculará el stock de sus repuestos. Queda registrado en la auditoría con el detalle de cada movimiento.`,
      confirmLabel: 'Eliminar',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await removeDuplicateMovements(ids);
      notify(`${res.removed} movimiento(s) eliminados y stock recalculado.`, 'success');
      await load();
    } catch (caught) {
      notify(asApiError(caught).response?.data?.error || 'No se pudieron eliminar los movimientos', 'error');
    } finally {
      setBusy(false);
    }
  };

  const selectBox = (m: ReviewMovement) =>
    isAdmin && m.removable ? (
      <label className="-m-2 inline-flex cursor-pointer p-2">
        <input
          type="checkbox"
          aria-label={`Eliminar movimiento ${m.reason}`}
          className="mt-1 h-5 w-5 accent-rose-600"
          checked={selected.has(m.id)}
          onChange={() => toggle(m.id)}
        />
      </label>
    ) : (
      <span className="block w-5" title={m.origin === 'APPSHEET' ? 'Corrígelo en AppSheet' : 'No se elimina desde aquí'} />
    );

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <PageHeader
        title="Revisión de inventario"
        description="Busca errores en el stock y en los movimientos: repuestos que no cuadran, copias que dejaron importaciones antiguas y salidas capturadas dos veces."
        icon={<ShieldCheck size={22} />}
        actions={
          <>
            {isAdmin && selected.size > 0 && (
              <Button variant="danger" onClick={() => void removeSelected()} disabled={busy}>
                <Trash2 size={15} /> Eliminar seleccionados ({selected.size})
              </Button>
            )}
            <Button variant="secondary" onClick={() => void load()} disabled={loading || busy}>
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> Volver a revisar
            </Button>
          </>
        }
      />

      {error && <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-700">{error}</div>}

      {loading && !review ? (
        <div className="flex items-center gap-2 p-8 text-sm text-slate-500">
          <Loader2 size={16} className="animate-spin" /> Revisando inventario…
        </div>
      ) : review ? (
        <div className="space-y-5">
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {totalIssues === 0
              ? 'Sin problemas encontrados.'
              : `${totalIssues} hallazgo(s).`}{' '}
            Revisado {formatDateTime(review.generated_at)}.
            {!isAdmin && ' Solo un Administrador puede corregir desde aquí.'}
          </p>

          <Section
            icon={<Copy size={18} />}
            title="Copias de importaciones antiguas"
            count={review.legacy_copies.length}
            help="Movimientos que repiten uno ya importado de AppSheet (mismo repuesto, persona, cantidad y motivo, aunque cambien acentos o mayúsculas). Descuentan o suman dos veces. Vienen preseleccionados para eliminarse."
          >
            <table className="w-full min-w-[640px]">
              <thead>
                <tr>
                  <th className={th} />
                  <th className={th}>Repuesto</th>
                  <th className={th}>Copia (se elimina)</th>
                  <th className={th}>Original de AppSheet (se queda)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {review.legacy_copies.map((row) => (
                  <tr key={row.copy.id}>
                    <td className={`${td} w-8`}>{selectBox(row.copy)}</td>
                    <td className={td}>
                      <div className="font-mono text-xs font-bold">{row.code}</div>
                      <div className="text-xs text-slate-500">{row.name}</div>
                    </td>
                    <td className={td}><MovementCell m={row.copy} /></td>
                    <td className={td}><MovementCell m={row.original} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>

          <Section
            icon={<Wrench size={18} />}
            title="Posibles dobles capturas"
            count={review.double_captures.length}
            help="La misma persona registró el mismo movimiento dos o más veces en menos de 10 minutos. Puede ser un doble toque o un registro legítimo: revisa y marca solo los que sobran. Los de AppSheet se corrigen en AppSheet."
          >
            <table className="w-full min-w-[640px]">
              <thead>
                <tr>
                  <th className={th}>Repuesto</th>
                  <th className={th}>Movimientos (marca los que sobran)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {review.double_captures.map((row) => (
                  <tr key={row.movements[0].id}>
                    <td className={`${td} w-48`}>
                      <div className="font-mono text-xs font-bold">{row.code}</div>
                      <div className="text-xs text-slate-500">{row.name}</div>
                    </td>
                    <td className={td}>
                      <ul className="space-y-2">
                        {row.movements.map((m) => (
                          <li key={m.id} className="flex items-start gap-3">
                            {selectBox(m)}
                            <MovementCell m={m} />
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>

          <Section
            icon={<Scale size={18} />}
            title="Stock que no cuadra con sus movimientos"
            count={review.stock_mismatches.length}
            help="El stock guardado del repuesto no es igual a la suma de sus entradas y salidas. Corrige primero las copias y dobles capturas de arriba; luego «Corregir stock» deja cada uno igual a su historial. Si la suma da negativa faltan entradas por registrar: haz un conteo físico de ese repuesto."
            actions={
              isAdmin && fixable.length > 0 ? (
                <Button onClick={() => void fixStock()} disabled={busy}>
                  {busy ? <Loader2 size={15} className="animate-spin" /> : <Scale size={15} />} Corregir stock
                </Button>
              ) : undefined
            }
          >
            <table className="w-full min-w-[560px]">
              <thead>
                <tr>
                  <th className={th}>Repuesto</th>
                  <th className={`${th} text-right`}>Stock guardado</th>
                  <th className={`${th} text-right`}>Suma de movimientos</th>
                  <th className={`${th} text-right`}>Diferencia</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {review.stock_mismatches.map((row) => (
                  <tr key={row.item_id}>
                    <td className={td}>
                      <span className="font-mono text-xs font-bold">{row.code}</span>{' '}
                      <span className="text-xs text-slate-500">{row.name}</span>
                    </td>
                    <td className={`${td} text-right`}>{qty(row.stock)}</td>
                    <td className={`${td} text-right font-bold ${row.ledger < 0 ? 'text-rose-600 dark:text-rose-400' : ''}`}>
                      {qty(row.ledger)}
                      {row.ledger < 0 && <div className="text-[10px] font-semibold">Requiere conteo físico</div>}
                    </td>
                    <td className={`${td} text-right font-bold text-amber-700 dark:text-amber-400`}>{signed(row.diff)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        </div>
      ) : null}
    </div>
  );
};
