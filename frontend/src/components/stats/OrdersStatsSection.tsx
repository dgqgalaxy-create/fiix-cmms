import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';
import { AlertTriangle, ChevronRight, Loader2, X } from 'lucide-react';
import {
  getStatsOrdersOverview,
  type AgingResponse, type FailureGroup, type OrdersOverviewOrder, type OrdersOverviewResponse, type TimeRow,
} from '../../api/stats';
import { appLocale } from '../../i18n/locale';
import { formatDate, formatDateTime } from '../../utils/dateUtils';
import { formatWorkOrderFolio } from '../../utils/folio';
import { formatMinutes, STATUS_LABELS, TYPE_LABELS } from '../../utils/dailyReport';

const panel = 'rounded-2xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900';
const chartTooltip = { contentStyle: { borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 12 } };

interface Drill {
  title: string;
  ids: string[];
}

const bucketLabel = (key: string, granularity: OrdersOverviewResponse['granularity']) => {
  const date = new Date(`${key}T12:00:00Z`);
  if (granularity === 'month') return date.toLocaleDateString(appLocale(), { timeZone: 'UTC', month: 'short', year: 'numeric' });
  const label = date.toLocaleDateString(appLocale(), { timeZone: 'UTC', day: 'numeric', month: 'short' });
  return granularity === 'week' ? `Sem. ${label}` : label;
};

const Card = ({ title, subtitle, children, action }: { title: string; subtitle?: string; children: ReactNode; action?: ReactNode }) => (
  <div className={`${panel} p-3 sm:p-4`}>
    <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
      <div>
        <h2 className="text-sm font-bold text-slate-800 dark:text-slate-100">{title}</h2>
        {subtitle && <p className="text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>}
      </div>
      {action}
    </div>
    {children}
  </div>
);

const Tile = ({ label, value, detail, tone, onClick }: { label: string; value: string; detail?: string; tone?: 'rose' | 'emerald' | 'sky'; onClick?: () => void }) => {
  const color = tone === 'rose' ? 'text-rose-600 dark:text-rose-400' : tone === 'emerald' ? 'text-emerald-600 dark:text-emerald-400' : tone === 'sky' ? 'text-sky-600 dark:text-sky-400' : 'text-slate-800 dark:text-slate-100';
  const body = (
    <>
      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">{label}</p>
      <p className={`mt-1 text-2xl font-extrabold tabular-nums sm:text-3xl ${color}`}>{value}</p>
      {detail && <p className="mt-1 text-[11px] leading-snug text-slate-500 dark:text-slate-400">{detail}</p>}
    </>
  );
  return onClick ? (
    <button type="button" onClick={onClick} className={`${panel} p-3 text-left transition-colors hover:border-emerald-300 sm:p-4`}>{body}</button>
  ) : (
    <div className={`${panel} p-3 sm:p-4`}>{body}</div>
  );
};

/** Fila con barra proporcional; al tocarla se abre la lista de órdenes. */
const BarRow = ({ label, sub, value, max, display, onClick, tone = 'bg-rose-500' }: { label: string; sub?: string; value: number; max: number; display: string; onClick: () => void; tone?: string }) => (
  <li>
    <button type="button" onClick={onClick} className="group w-full rounded-lg px-2 py-1.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="min-w-0 truncate font-medium text-slate-800 dark:text-slate-100">{label}</span>
        <span className="shrink-0 font-bold tabular-nums text-slate-700 dark:text-slate-200">{display}</span>
      </div>
      {sub && <p className="text-[11px] text-slate-500 dark:text-slate-400">{sub}</p>}
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${max ? Math.max(4, (value / max) * 100) : 0}%` }} />
      </div>
    </button>
  </li>
);

const OrdersModal = ({ drill, orders, onClose }: { drill: Drill; orders: Map<string, OrdersOverviewOrder>; onClose: () => void }) => {
  const rows = drill.ids.map((id) => orders.get(id)).filter((o): o is OrdersOverviewOrder => Boolean(o));
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={drill.title} onClick={onClose}>
      <div className="flex max-h-[85dvh] w-full flex-col rounded-t-2xl bg-white shadow-xl dark:bg-slate-900 sm:max-w-2xl sm:rounded-2xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
          <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">{drill.title} <span className="font-normal text-slate-500">· {rows.length}</span></h3>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Cerrar"><X size={18} /></button>
        </div>
        <ul className="divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
          {rows.length === 0 && <li className="px-4 py-6 text-center text-sm text-slate-500">Sin órdenes.</li>}
          {rows.map((o) => (
            <li key={o.id}>
              <Link to={`/dashboard?folio=${o.folio}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/60">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 text-xs">
                    <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">{formatWorkOrderFolio(o.folio)}</span>
                    <span className="text-slate-500">{TYPE_LABELS[o.maintenance_type] ?? o.maintenance_type}</span>
                    <span className="text-slate-300">·</span>
                    <span className="text-slate-500">{STATUS_LABELS[o.status] ?? o.status}</span>
                    {o.machine_stopped && <span className="font-semibold text-rose-600">Máquina parada</span>}
                  </div>
                  <p className="truncate text-sm font-medium text-slate-800 dark:text-slate-100">{o.title}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {o.completed_at
                      ? `${o.asset ?? 'Sin equipo'} · levantada ${formatDateTime(o.created_at)} · finalizada ${formatDate(o.completed_at)}`
                      : `${o.asset ?? 'Sin equipo'} · levantada ${formatDateTime(o.created_at)}`}
                  </p>
                </div>
                <ChevronRight size={16} className="shrink-0 text-slate-400" />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};

const FailureList = ({ group, onDrill, label }: { group: FailureGroup; onDrill: (drill: Drill) => void; label: string }) => {
  const max = Math.max(0, ...group.rows.map((r) => r.count));
  return (
    <>
      {group.rows.length === 0 ? (
        <p className="py-2 text-sm text-slate-500 dark:text-slate-400">
          {label === 'Problema' ? 'Ninguna falla tiene problema capturado en el periodo.' : 'Ninguna falla tiene causa capturada en el periodo.'}
        </p>
      ) : (
        <ul className="space-y-0.5">
          {group.rows.map((row) => (
            <BarRow key={row.id} label={row.name} value={row.count} max={max} display={String(row.count)} tone="bg-amber-500"
              onClick={() => onDrill({ title: `${label}: ${row.name}`, ids: row.order_ids })} />
          ))}
        </ul>
      )}
      {group.uncoded.count > 0 && (
        <button type="button" onClick={() => onDrill({ title: `Fallas sin ${label.toLowerCase()}`, ids: group.uncoded.order_ids })}
          className="mt-3 w-full rounded-lg bg-slate-50 px-3 py-2 text-left text-xs text-slate-600 hover:bg-slate-100 dark:bg-slate-800/60 dark:text-slate-300 dark:hover:bg-slate-800">
          {`${group.uncoded.count} falla(s) sin ${label === 'Problema' ? 'problema' : 'causa'}. Captúralo al cerrar la OT para ver aquí qué se repite.`}
        </button>
      )}
    </>
  );
};

const timeCell = (stat: TimeRow['response']) => (
  stat.count ? (
    <>
      <span className="font-semibold tabular-nums">{formatMinutes(stat.median)}</span>
      <span className="block text-[10px] text-slate-500">{`prom. ${formatMinutes(stat.avg)}`}</span>
    </>
  ) : <span className="text-slate-400">—</span>
);

/** Estadística → Órdenes de trabajo: qué entró, qué se cerró, qué falla más y cuánto se tarda. */
export function OrdersStatsSection({ from, to, aging, reloadKey }: { from: string; to: string; aging: AgingResponse | null; reloadKey: number }) {
  const [data, setData] = useState<OrdersOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [drill, setDrill] = useState<Drill | null>(null);
  const [failureView, setFailureView] = useState<'problems' | 'causes'>('problems');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await getStatsOrdersOverview(from, to));
    } catch (err) {
      const message = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      setError(message ?? 'No se pudo cargar la estadística de órdenes.');
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    // Recarga al cambiar el periodo o al tocar «Actualizar».
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, reloadKey]);

  const orders = useMemo(() => new Map((data?.orders ?? []).map((o) => [o.id, o])), [data]);
  const series = useMemo(
    () => (data?.series ?? []).map((row) => ({ ...row, name: bucketLabel(row.key, data?.granularity ?? 'day'), Creadas: row.created, Finalizadas: row.completed })),
    [data]
  );
  const agingChart = useMemo(() => (aging?.buckets ?? []).map((b) => ({ name: b.label, cantidad: b.count })), [aging]);

  if (loading && !data) {
    return <div className="flex items-center justify-center py-16 text-slate-400"><Loader2 className="mr-2 animate-spin" size={18} /> Cargando estadística de órdenes…</div>;
  }
  if (error && !data) {
    return <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"><AlertTriangle size={16} /> {error}</div>;
  }
  if (!data) return null;

  const t = data.totals;
  const oldestDays = Math.max(0, ...(aging?.orders ?? []).map((o) => o.days));
  const maxFailures = Math.max(0, ...data.top_assets.map((a) => a.failures));
  const chartSubtitle = data.granularity === 'day'
    ? 'Por día. Si las barras verdes quedan debajo de las grises, el trabajo pendiente crece. Toca una barra para ver las órdenes.'
    : data.granularity === 'week'
      ? 'Por semana. Si las barras verdes quedan debajo de las grises, el trabajo pendiente crece. Toca una barra para ver las órdenes.'
      : 'Por mes. Si las barras verdes quedan debajo de las grises, el trabajo pendiente crece. Toca una barra para ver las órdenes.';
  const PRIORITY_ROW: Record<string, string> = { URGENTE: 'Prioridad urgente', NORMAL: 'Prioridad normal', BAJO: 'Prioridad baja' };
  const timeRows: { label: string; row: TimeRow }[] = [
    { label: 'Todas', row: data.times.all },
    ...data.times.by_priority.map((r) => ({ label: PRIORITY_ROW[r.key] ?? r.key, row: r })),
    ...data.times.by_type.map((r) => ({ label: TYPE_LABELS[r.key] ?? r.key, row: r })),
  ];

  return (
    <section className="space-y-4">
      {error && <p className="text-sm text-rose-600">{error}</p>}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 xl:grid-cols-4">
        <Tile label="OT creadas" value={String(t.created)}
          detail={`${t.created_by_type.CORRECTIVO} correctivas · ${t.created_by_type.PREVENTIVO} preventivas · ${t.created_by_type.SERVICIO} servicios`}
          onClick={() => setDrill({ title: 'OT creadas en el periodo', ids: data.created_ids })} />
        <Tile label="OT finalizadas" value={String(t.completed)} tone="emerald"
          detail={`${t.completed_by_type.CORRECTIVO} correctivas · ${t.completed_by_type.PREVENTIVO} preventivas · ${t.completed_by_type.SERVICIO} servicios`}
          onClick={() => setDrill({ title: 'OT finalizadas en el periodo', ids: data.completed_ids })} />
        <Tile label="Balance" value={`${t.balance > 0 ? '+' : ''}${t.balance}`} tone={t.balance >= 0 ? 'emerald' : 'rose'}
          detail={t.balance >= 0 ? 'Se cerraron igual o más de las que entraron' : `Entraron ${-t.balance} más de las que se cerraron · ${t.created_still_open} de las creadas siguen abiertas`}
          onClick={() => setDrill({ title: 'Creadas en el periodo que siguen abiertas', ids: data.created_open_ids })} />
        <Tile label="Abiertas hoy" value={String(t.open_now)} tone="sky" detail={oldestDays ? `La más antigua lleva ${oldestDays} días` : 'Sin órdenes abiertas'} />
      </div>

      <Card title="Creadas vs finalizadas" subtitle={chartSubtitle}>
        <ResponsiveContainer width="100%" height={260}>
          <BarChart data={series} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
            onClick={(state) => {
              const index = typeof state?.activeTooltipIndex === 'number' ? state.activeTooltipIndex : Number(state?.activeTooltipIndex);
              const row = Number.isInteger(index) ? data.series[index] : undefined;
              if (row) setDrill({ title: `Órdenes · ${bucketLabel(row.key, data.granularity)}`, ids: [...new Set([...row.created_ids, ...row.completed_ids])] });
            }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="name" tick={{ fontSize: 10 }} interval="preserveStartEnd" minTickGap={12} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
            <Tooltip {...chartTooltip} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar dataKey="Creadas" fill="#94a3b8" radius={[4, 4, 0, 0]} cursor="pointer" />
            <Bar dataKey="Finalizadas" fill="#059669" radius={[4, 4, 0, 0]} cursor="pointer" />
          </BarChart>
        </ResponsiveContainer>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Equipos con más fallas" subtitle={`OT correctivas o con máquina parada levantadas en el periodo (${t.failures}) y tiempo de paro registrado.`}>
          {data.top_assets.length === 0 ? (
            <p className="py-2 text-sm text-slate-500 dark:text-slate-400">Sin fallas en el periodo.</p>
          ) : (
            <ul className="space-y-0.5">
              {data.top_assets.map((a) => (
                <BarRow key={a.id} label={a.name} sub={`${a.code}${a.downtime_minutes ? ` · paro ${formatMinutes(a.downtime_minutes)}` : ''}`}
                  value={a.failures} max={maxFailures} display={`${a.failures} falla(s)`}
                  onClick={() => setDrill({ title: `Fallas de ${a.name}`, ids: a.order_ids })} />
              ))}
            </ul>
          )}
        </Card>

        <Card
          title="Fallas más frecuentes"
          subtitle="Según el código de falla capturado en la OT."
          action={(
            <div className="flex rounded-lg border border-slate-200 p-0.5 text-xs font-semibold dark:border-slate-700" role="group" aria-label="Agrupar fallas por">
              {(['problems', 'causes'] as const).map((view) => (
                <button key={view} type="button" aria-pressed={failureView === view} onClick={() => setFailureView(view)}
                  className={`rounded-md px-2.5 py-1 ${failureView === view ? 'bg-emerald-600 text-white' : 'text-slate-600 dark:text-slate-300'}`}>
                  {view === 'problems' ? 'Problema' : 'Causa'}
                </button>
              ))}
            </div>
          )}
        >
          <FailureList group={failureView === 'problems' ? data.problems : data.causes} onDrill={setDrill} label={failureView === 'problems' ? 'Problema' : 'Causa'} />
        </Card>
      </div>

      <Card title="Tiempos de atención" subtitle="OT finalizadas en el periodo. Se muestra la mediana (la mitad tarda menos) y abajo el promedio.">
        <div className="-mx-3 overflow-x-auto sm:mx-0">
          <table className="w-full min-w-[520px] text-left text-xs">
            <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
              <tr>
                <th className="px-3 py-2">Grupo</th>
                <th className="px-3 py-2 text-center">OT</th>
                <th className="px-3 py-2" title="De que se levanta a que se empieza a atender">Respuesta</th>
                <th className="px-3 py-2" title="Tiempo de trabajo registrado con el cronómetro de la OT">Reparación</th>
                <th className="px-3 py-2" title="De que se levanta a que se finaliza">Total abierta</th>
              </tr>
            </thead>
            <tbody>
              {timeRows.map(({ label, row }, index) => (
                <tr key={label} className={`border-t border-slate-100 dark:border-slate-800 ${index === 0 ? 'bg-emerald-50/40 font-semibold dark:bg-emerald-950/20' : ''}`}>
                  <td className="px-3 py-2 text-slate-700 dark:text-slate-200">{label}</td>
                  <td className="px-3 py-2 text-center tabular-nums">{row.count}</td>
                  <td className="px-3 py-2">{timeCell(row.response)}</td>
                  <td className="px-3 py-2">{timeCell(row.repair)}</td>
                  <td className="px-3 py-2">{timeCell(row.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
          Respuesta: de que se levanta a que se inicia. Reparación: tiempo registrado con el cronómetro (solo OT que lo usaron). Total abierta: de que se levanta a que se finaliza.
        </p>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Antigüedad de las abiertas" subtitle="Situación actual (no depende del periodo).">
          <ResponsiveContainer width="100%" height={180}>
            <BarChart data={agingChart} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="name" tick={{ fontSize: 11 }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
              <Tooltip {...chartTooltip} />
              <Bar dataKey="cantidad" name="OT" radius={[6, 6, 0, 0]} fill="#0ea5e9" />
            </BarChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Abiertas más antiguas">
          {(aging?.oldest ?? []).length === 0 ? (
            <p className="py-2 text-sm text-slate-500 dark:text-slate-400">Sin órdenes abiertas.</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {(aging?.oldest ?? []).slice(0, 6).map((o) => (
                <li key={o.id}>
                  <Link to={`/dashboard?folio=${o.folio}`} className="flex items-center gap-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-800/60">
                    <span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400">{formatWorkOrderFolio(o.folio)}</span>
                    <span className="min-w-0 flex-1 truncate text-slate-600 dark:text-slate-300">{o.asset?.name ?? '—'} · {STATUS_LABELS[o.status] ?? o.status}</span>
                    <span className="shrink-0 font-bold tabular-nums text-rose-600 dark:text-rose-400">{o.days} d</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {drill && <OrdersModal drill={drill} orders={orders} onClose={() => setDrill(null)} />}
    </section>
  );
}
