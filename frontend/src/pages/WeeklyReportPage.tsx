import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChevronLeft, ChevronRight, Download, RefreshCw } from 'lucide-react';
import { getWorkOrders, updateWorkOrder, type WorkOrder } from '../api/workOrders';
import { WorkOrderDetailModal } from '../components/WorkOrderDetailModal';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { useSocketRefresh } from '../hooks/useSocketRefresh';
import { formatWorkOrderFolio } from '../utils/folio';
import { monthDays, monthLabel, shiftMonth, addDays, plantDay, weekStart, weekNumber, weekQuery, weeklyReport, weeklyCompletions, repairMs, historyReport, REPORT_TZ, REPORT_STATUSES, REPORT_TYPES, REPORT_LABELS, TYPE_LABELS } from '../utils/weeklyReport';
import { DetailSkeleton } from '../components/common/Skeleton';
import { Skeleton } from '../components/common/Skeleton';
import { appLocale } from '../i18n/locale';

const dayLabel = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString(appLocale(), { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'short' });
const timestamp = (value?: string) => value ? new Date(value).toLocaleString(appLocale(), { timeZone: REPORT_TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const durationLabel = (ms: number): string => {
  const total = Math.round(ms / 60000);
  if (total < 60) return `${total} min`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h < 24) return m ? `${h} h ${m} min` : `${h} h`;
  const d = Math.floor(h / 24);
  const hh = h % 24;
  return hh ? `${d} d ${hh} h` : `${d} d`;
};
const button = 'rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800';
const dayDivider = 'border-l-2 border-slate-300 dark:border-slate-600';
const panel = 'overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900';
const statusColor = { PENDIENTE: 'text-amber-700 dark:text-amber-300', EN_PROCESO: 'text-sky-700 dark:text-sky-300', EN_ESPERA: 'text-orange-700 dark:text-orange-300', FINALIZADO: 'text-emerald-700 dark:text-emerald-300', ANULADO: 'text-slate-500 dark:text-slate-400' };

export default function WeeklyReportPage() {
  const [params, setParams] = useSearchParams();
  const monthly = params.get('period') === 'month';
  const history = params.get('period') === 'history';
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<WorkOrder | null>(null);
  const [now, setNow] = useState(Date.now);
  const today = plantDay(new Date(now));
  const currentWeek = monthly ? `${today.slice(0, 7)}-01` : weekStart(today);
  // null follows the current week, including when the page stays open across midnight.
  const [selectedWeek, setSelectedWeek] = useState<string | null>(null);
  const monday = (monthly ? selectedMonth : selectedWeek) ?? currentWeek;
  const dayCount = monthly ? monthDays(monday) : 7;
  const periodKey = history ? 'history' : `${monthly ? 'month' : 'week'}:${monday}`;
  const sunday = addDays(monday, dayCount - 1);
  const [loaded, setLoaded] = useState<{ week: string; orders: WorkOrder[]; completed: WorkOrder[]; at: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const controller = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setLoading(true);
    setError('');
    try {
      if (history) {
        const orders = await getWorkOrders({ sort: 'oldest' }, request.signal);
        if (!request.signal.aborted) setLoaded({ week: 'history', orders, completed: [], at: new Date().toISOString() });
      } else {
        const range = weekQuery(monday, dayCount);
        const [orders, completed] = await Promise.all([
          getWorkOrders({ ...range, sort: 'oldest' }, request.signal),
          getWorkOrders({ status: 'FINALIZADO', completedFrom: range.startDate, completedTo: range.endDate }, request.signal),
        ]);
        if (!request.signal.aborted) setLoaded({ week: periodKey, orders, completed, at: new Date().toISOString() });
      }
    } catch {
      if (!request.signal.aborted) setError('No se pudo actualizar el informe. Verifica la conexión e intenta nuevamente.');
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }, [monday, dayCount, periodKey]);

  useEffect(() => {
    // Fetch the selected week from the external API and reset its loading state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const timer = window.setInterval(() => { setNow(Date.now()); void load(); }, 60_000);
    const resume = () => { setNow(Date.now()); void load(); };
    window.addEventListener('focus', resume);
    window.addEventListener('online', resume);
    return () => { controller.current?.abort(); clearInterval(timer); window.removeEventListener('focus', resume); window.removeEventListener('online', resume); };
  }, [load]);
  useSocketRefresh(['refresh_work_orders', 'work_order_updated', 'connect'], load);
  const data = loaded?.week === periodKey ? loaded : null;
  const report = useMemo(() => weeklyReport(history ? [] : (data?.orders ?? []), monday, today, dayCount), [history, data, monday, today, dayCount]);
  const completionData = useMemo(() => weeklyCompletions(history ? [] : (data?.completed ?? []), monday, today, dayCount), [history, data, monday, today, dayCount]);
  const historyData = useMemo(() => (history && data ? historyReport(data.orders, now) : null), [history, data, now]);
  const completedTotal = completionData.reduce((sum, day) => sum + day.PREVENTIVO + day.CORRECTIVO + day.SERVICIO, 0);
  const selectWeek = (day: string) => {
    if (!day) return;
    const week = monthly ? `${day.slice(0, 7)}-01` : weekStart(day);
    if (week <= currentWeek) (monthly ? setSelectedMonth : setSelectedWeek)(week === currentWeek ? null : week);
  };

  const downloadPdf = async () => {
    if (!data || loading || exporting) return;
    setExporting(true);
    setExportError('');
    try {
      const { downloadWeeklyReportPdf } = await import('../utils/weeklyReportPdf');
      downloadWeeklyReportPdf({ monthly, monday, today, orders: data.orders, completed: data.completed, updatedAt: data.at, now });
    } catch {
      setExportError('No se pudo generar el PDF. Intenta descargarlo nuevamente.');
    } finally {
      setExporting(false);
    }
  };

  return <div className="space-y-6 text-slate-800 dark:text-slate-100">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div><h1 className="text-2xl font-bold sm:text-3xl">Informes</h1><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">OT agrupadas por fecha de levantamiento, con su estado actualizado.</p></div>
      <div className="flex flex-wrap gap-2">
        {!history && <button type="button" className={`${button} inline-flex items-center gap-2`} onClick={() => void downloadPdf()} disabled={!data || loading || exporting || !!error}>
          <Download size={16} />{exporting ? 'Generando PDF…' : 'Descargar PDF'}
        </button>}
        <Link to="/dashboard" className={button}>Órdenes de Trabajo</Link>
      </div>
    </div>
    <div className="flex gap-2 overflow-x-auto pb-1" aria-label="Tipo de informe">
      <Link to="/daily-report" className={`${button} shrink-0`}>Diario</Link>
      {([['week', 'Semanal'], ['month', 'Mensual'], ['history', 'Histórico']] as const).map(([period, label]) => {
        const active = period === 'week' ? !monthly && !history : period === 'month' ? monthly : history;
        return <button key={period} type="button" aria-pressed={active} onClick={() => { setParams(period === 'week' ? {} : { period }); setExportError(''); }} className={`${button} ${active ? 'bg-emerald-600 text-white hover:bg-emerald-700' : ''}`}>{label}</button>;
      })}
    </div>
    {!history && <section className={`${panel} grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-center`}>
      <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-3">
        <button className={button} onClick={() => selectWeek(monthly ? shiftMonth(monday, -1) : addDays(monday, -7))} aria-label={monthly ? 'Mes anterior' : 'Semana anterior'}><ChevronLeft size={18} /></button>
        <label className="text-sm font-semibold">{monthly ? 'Mes' : 'Semana del'} <input aria-label={monthly ? 'Seleccionar mes' : 'Seleccionar fecha de la semana'} type={monthly ? 'month' : 'date'} value={monthly ? monday.slice(0, 7) : monday} max={monthly ? today.slice(0, 7) : today} onChange={e => selectWeek(e.target.value)} className="ml-2 rounded-lg border border-slate-200 bg-transparent p-2 dark:border-slate-700" /></label>
        <button className={button} onClick={() => selectWeek(monthly ? shiftMonth(monday, 1) : addDays(monday, 7))} disabled={monday >= currentWeek} aria-label={monthly ? 'Mes siguiente' : 'Semana siguiente'}><ChevronRight size={18} /></button>
        <button className={button} onClick={() => (monthly ? setSelectedMonth : setSelectedWeek)(null)}>{monthly ? 'Mes actual' : 'Semana actual'}</button>
        <button className={`${button} inline-flex items-center gap-2`} onClick={() => void load()} disabled={loading}><RefreshCw size={16} className={loading ? 'animate-spin' : ''} />Actualizar</button>
      </div>
      <p className="mt-3 font-semibold capitalize">{dayLabel(monday)} al {dayLabel(sunday)} · {sunday.slice(0, 4)}</p>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Hora de planta (Ciudad de México). {data ? `Última actualización: ${timestamp(data.at)}` : 'Consultando datos…'}</p>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3 border-t border-slate-100 pt-4 text-center dark:border-slate-800 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0" aria-live="polite">
        <div className="border-r border-slate-100 pr-3 dark:border-slate-800">
          <h2 className="text-sm font-bold tracking-wider text-slate-700 dark:text-slate-200">{monthly ? 'MES' : 'SEMANA'}</h2>
          <p className="mt-2 text-4xl font-extrabold tabular-nums text-slate-800 dark:text-slate-100">{monthly ? Number(monday.slice(5, 7)) : weekNumber(monday)}</p>
        </div>
        <div className="min-w-0">
        <h2 className="text-sm font-bold tracking-wider text-slate-700 dark:text-slate-200">CUMPLIMIENTO</h2>
        <p className="mt-2 text-4xl font-extrabold tabular-nums text-emerald-600 dark:text-emerald-400">
          {data && report.valid > 0 ? `${(report.totals.FINALIZADO / report.valid * 100).toFixed(1)} %` : '—'}
        </p>
        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
          {data ? report.valid > 0 ? `${report.totals.FINALIZADO} de ${report.valid} OT válidas finalizadas` : 'Sin OT válidas en este periodo' : loading ? 'Cargando…' : 'Datos no disponibles'}
        </p>
        </div>
      </div>
    </section>}
    {exportError && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{exportError}</p>}
    {error && <div role="alert" className="rounded-xl bg-red-50 p-4 text-red-800 dark:bg-red-950 dark:text-red-200">{error}{data && ' Se muestran los últimos datos recibidos.'}</div>}
    {!data && loading && <div className="p-6"><DetailSkeleton /></div>}
    {history ? (
      <section className="space-y-6">
        <section className={`${panel} p-4`}>
          <h2 className="text-lg font-bold">Histórico completo</h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Todas las OT registradas desde el inicio · Hora de planta (Ciudad de México). {data ? `Última actualización: ${timestamp(data.at)}` : 'Consultando datos…'}</p>
          {historyData ? (
            <>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800"><p className="text-sm">Total levantadas</p><strong className="text-2xl">{historyData.total}</strong></div>
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800"><p className="text-sm">Solicitudes válidas · base del 100 %</p><strong className="text-2xl">{historyData.valid}</strong></div>
                {REPORT_STATUSES.map(status => (
                  <div key={status} className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
                    <p className={`text-sm ${statusColor[status]}`}>{REPORT_LABELS[status]}</p>
                    <strong className="text-2xl">{historyData.totals[status]}</strong>
                    <span className="ml-3 text-sm text-slate-500 dark:text-slate-400">{status === 'ANULADO' ? 'Fuera del porcentaje' : historyData.valid ? `${(historyData.totals[status] / historyData.valid * 100).toFixed(1)} %` : '—'}</span>
                  </div>
                ))}
              </div>
              <div className="mt-6 grid gap-3 sm:grid-cols-3">
                {([['Respuesta promedio', historyData.kpis.response], ['Reparación promedio', historyData.kpis.repair], ['Ciclo promedio', historyData.kpis.cycle]] as [string, { valueMs: number | null; sample: number }][]).map(([label, kpi]) => (
                  <div key={label} className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                    <p className="text-sm text-slate-500 dark:text-slate-400">{label}</p>
                    <strong className="text-xl">{kpi.valueMs == null ? '—' : durationLabel(kpi.valueMs)}</strong>
                    <p className="text-xs text-slate-400">{kpi.sample ? `${kpi.sample} OT` : 'sin datos'}</p>
                  </div>
                ))}
              </div>
            </>
          ) : loading ? <div className="py-4"><Skeleton className="h-3 w-40" /></div> : <p className="py-4 text-slate-500 dark:text-slate-400">Sin datos disponibles.</p>}
        </section>

        {historyData && (
          <>
            <section className={`${panel} p-4`}>
              <h2 className="mb-3 text-lg font-bold">Matriz estado × tipo</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-center text-sm border-collapse">
                  <thead className="bg-slate-100 dark:bg-slate-800">
                    <tr><th className="p-2 text-left">Estado</th>{REPORT_TYPES.map(type => <th key={type} className="p-2">{TYPE_LABELS[type]}</th>)}<th className="p-2 font-bold">Total</th></tr>
                  </thead>
                  <tbody>
                    {historyData.statusByType.map(row => (
                      <tr key={row.status} className="border-t border-slate-200 dark:border-slate-700">
                        <th className={`p-2 text-left ${statusColor[row.status]}`}>{REPORT_LABELS[row.status]}</th>
                        {REPORT_TYPES.map(type => <td key={type} className="p-2 tabular-nums">{row.counts[type]}</td>)}
                        <td className="p-2 font-bold tabular-nums">{historyData.totals[row.status]}</td>
                      </tr>
                    ))}
                    <tr className="border-t border-slate-200 bg-slate-50 font-bold dark:border-slate-700 dark:bg-slate-800">
                      <th className="p-2 text-left">Total</th>
                      {REPORT_TYPES.map(type => <td key={type} className="p-2 tabular-nums">{historyData.byType[type]}</td>)}
                      <td className="p-2 tabular-nums">{historyData.total}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

            <section className={`${panel} p-4 sm:p-5`}>
              <h2 className="text-lg font-bold">Evolución mensual</h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Órdenes levantadas vs finalizadas por mes.</p>
              <div className="mt-4 h-80 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={historyData.monthly} accessibilityLayer margin={{ top: 10, right: 8, bottom: 8, left: 0 }} barGap={2} barCategoryGap="20%">
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border)" />
                    <XAxis dataKey="label" interval="preserveStartEnd" tick={{ fill: 'var(--color-fg-muted)', fontSize: 11 }} tickLine={false} axisLine={false} />
                    <YAxis width={40} allowDecimals={false} domain={[0, 'auto']} tick={{ fill: 'var(--color-fg-muted)', fontSize: 11 }} tickLine={false} axisLine={false} label={{ value: 'OT', position: 'insideTopLeft', fill: 'var(--color-fg-muted)', fontSize: 10 }} />
                    <Tooltip contentStyle={{ borderRadius: '12px', border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-fg)' }} />
                    <Legend wrapperStyle={{ fontSize: 11, paddingTop: 10 }} />
                    <Bar dataKey="created" name="Levantadas" fill="#3b82f6" radius={[3, 3, 0, 0]} maxBarSize={32} />
                    <Bar dataKey="completed" name="Finalizadas" fill="#10b981" radius={[3, 3, 0, 0]} maxBarSize={32} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </>
        )}
      </section>
    ) : data && (
      <>

      <section className={`${panel} p-4`}>
        <h2 className="mb-3 text-lg font-bold">{monthly ? 'Totales mensuales' : 'Totales semanales'}</h2>
        <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
          <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800"><p className="text-xs sm:text-sm leading-snug">Total levantadas</p><strong className="text-2xl">{report.total}</strong></div>
          <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800"><p className="text-xs sm:text-sm leading-snug">Solicitudes válidas · base del 100 %</p><strong className="text-2xl">{report.valid}</strong></div>
          {REPORT_STATUSES.map(status => <div key={status} className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800"><p className={`text-xs sm:text-sm ${statusColor[status]}`}>{REPORT_LABELS[status]}</p><strong className="text-2xl">{report.totals[status]}</strong><span className="block text-xs text-slate-500 dark:text-slate-400 sm:ml-3 sm:inline sm:text-sm">{status === 'ANULADO' ? 'Fuera del porcentaje' : report.valid ? `${(report.totals[status] / report.valid * 100).toFixed(1)} %` : '—'}</span></div>)}
        </div>
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Las invalidadas se muestran para seguimiento y se excluyen del cálculo de porcentajes. Una OT finalizada después conserva su día original de levantamiento.</p>
      </section>
      <section className={`${panel} w-full p-4 sm:p-5`} aria-labelledby="weekly-completions-title">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="weekly-completions-title" className="text-lg font-bold">Órdenes finalizadas {monthly ? `en ${monthLabel(monday)}` : monday === currentWeek ? 'esta semana' : 'en la semana seleccionada'}</h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Por fecha de finalización, incluidas las solicitudes levantadas en periodos anteriores.</p>
          </div>
          <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">Total: {completedTotal} OT</p>
        </div>
        <div className="h-72 w-full min-w-0 sm:h-80">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={completionData} accessibilityLayer margin={{ top: 10, right: 8, bottom: 8, left: 0 }} barGap={2} barCategoryGap="20%">
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border)" />
              <XAxis dataKey="name" interval={monthly ? 'preserveStartEnd' : 0} tick={{ fill: 'var(--color-fg-muted)', fontSize: 11 }} tickLine={false} axisLine={false} />
              <YAxis width={40} allowDecimals={false} domain={[0, 'auto']} tick={{ fill: 'var(--color-fg-muted)', fontSize: 11 }} tickLine={false} axisLine={false} label={{ value: 'OT', position: 'insideTopLeft', fill: 'var(--color-fg-muted)', fontSize: 10 }} />
              <Tooltip labelFormatter={(_label, payload) => payload?.[0]?.payload?.date ? dayLabel(payload[0].payload.date) : ''} contentStyle={{ borderRadius: '12px', border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-fg)' }} />
              <Legend wrapperStyle={{ fontSize: 11, paddingTop: 10 }} />
              <Bar dataKey="PREVENTIVO" name="Preventivo" fill="#10b981" radius={[3, 3, 0, 0]} maxBarSize={32} />
              <Bar dataKey="CORRECTIVO" name="Correctivo" fill="#ef4444" radius={[3, 3, 0, 0]} maxBarSize={32} />
              <Bar dataKey="SERVICIO" name="Servicio" fill="#3b82f6" radius={[3, 3, 0, 0]} maxBarSize={32} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        {completedTotal === 0 && <p className="mt-2 text-center text-sm text-slate-500 dark:text-slate-400">No hay órdenes finalizadas en este periodo.</p>}
      </section>
      <section className={panel}>
        <h2 className="p-4 text-lg font-bold">{monthly ? `Resumen de ${monthLabel(monday)}` : `Resumen de la semana ${monday === currentWeek ? 'actual' : 'seleccionada'}`}</h2>
        {monthly ? <div className="overflow-x-auto">
          <table className="w-full text-center text-xs border-collapse">
            <caption className="sr-only">Resumen mensual por día. Cantidades en orden preventivo, correctivo y servicio.</caption>
            <thead className="bg-slate-100 dark:bg-slate-800"><tr>{['Día', ...REPORT_STATUSES.map(status => REPORT_LABELS[status]), 'Backlog', 'OT levantadas'].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead>
            <tbody>{report.days.map(day => <tr key={day.date} className={`border-t border-slate-200 dark:border-slate-700 ${day.date === today ? 'bg-emerald-50 dark:bg-emerald-950' : ''}`}>
              <th className="p-2 text-left whitespace-nowrap">{dayLabel(day.date)}</th>
              {REPORT_STATUSES.map(status => <td key={status} className="border-l border-slate-200 p-2 whitespace-nowrap dark:border-slate-700">{day.future ? '—' : REPORT_TYPES.map(type => day.counts[status][type]).join(' / ')}</td>)}
              <td className="p-2 font-bold">{day.future ? '—' : day.backlog}</td><td className="p-2 font-bold">{day.future ? '—' : day.items.length}</td>
            </tr>)}</tbody>
          </table>
          <p className="px-4 pt-2 text-xs text-slate-500">Cada celda: Preventivo / Correctivo / Servicio.</p>
        </div> : <>
        <div className="hidden w-full lg:block">
          <table className="w-full table-fixed border-collapse text-center text-[9px] leading-snug xl:text-[10px] 2xl:text-[11px] [&_td]:[overflow-wrap:anywhere] [&_th]:[overflow-wrap:anywhere]">
            <caption className="sr-only">Cantidad de órdenes por día de levantamiento, estado y tipo de mantenimiento</caption>
            <colgroup><col style={{ width: '12%' }} />{report.days.flatMap(day => REPORT_TYPES.map(type => <col key={`${day.date}-${type}`} style={{ width: `${88 / 21}%` }} />))}</colgroup>
            <thead className="bg-slate-100 dark:bg-slate-800"><tr><th rowSpan={2} scope="col" className="px-2 py-2 text-left">Estado de OT</th>{report.days.map(day => <th key={day.date} scope="colgroup" colSpan={3} className={`${dayDivider} px-1 py-2 capitalize ${day.date === today ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200' : ''}`}>{dayLabel(day.date)}{day.date === today ? ' · Hoy' : ''}</th>)}</tr><tr>{report.days.flatMap(day => REPORT_TYPES.map(type => <th key={`${day.date}-${type}`} scope="col" className={`px-0.5 py-1.5 font-medium ${type === REPORT_TYPES[0] ? dayDivider : ''}`}><abbr title={TYPE_LABELS[type]} className="no-underline">{{ PREVENTIVO: 'Prev.', CORRECTIVO: 'Corr.', SERVICIO: 'Serv.' }[type]}</abbr></th>))}</tr></thead>
            <tbody>{REPORT_STATUSES.map(status => <tr key={status} className="border-t border-slate-100 dark:border-slate-800"><th scope="row" className={`px-2 py-2 text-left ${statusColor[status]}`}>{REPORT_LABELS[status]}</th>{report.days.flatMap(day => REPORT_TYPES.map(type => <td key={`${day.date}-${type}`} className={`px-0.5 py-2 tabular-nums ${type === REPORT_TYPES[0] ? dayDivider : ''} ${day.future ? 'text-slate-400' : ''}`}>{day.future ? '—' : day.counts[status][type]}</td>))}</tr>)}
              <tr className="border-t border-slate-200 bg-slate-50 font-bold dark:border-slate-700 dark:bg-slate-800"><th scope="row" className="px-2 py-2 text-left">Backlog</th>{report.days.map(day => <td key={day.date} colSpan={3} className={`${dayDivider} px-1 py-2`}>{day.future ? '—' : day.backlog}</td>)}</tr>
              <tr className="border-t border-slate-200 bg-slate-50 font-bold dark:border-slate-700 dark:bg-slate-800"><th scope="row" className="px-2 py-2 text-left">OT levantadas</th>{report.days.map(day => <td key={day.date} colSpan={3} className={`${dayDivider} px-1 py-2`}>{day.future ? '—' : day.items.length}</td>)}</tr>
            </tbody>
          </table>
          <p className="px-4 pt-2 text-[10px] text-slate-500 dark:text-slate-400">Prev.: preventivos · Corr.: correctivos · Serv.: servicios</p>
        </div>
        <div className="grid gap-3 px-3 sm:grid-cols-2 lg:hidden">
          {report.days.map(day => <div key={day.date} className="min-w-0 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">
            <h3 className={`px-3 py-2 text-xs font-bold capitalize ${day.date === today ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200' : 'bg-slate-100 dark:bg-slate-800'}`}>{dayLabel(day.date)}{day.date === today ? ' · Hoy' : ''}</h3>
            <table className="w-full table-fixed text-center text-[10px] leading-snug [&_td]:[overflow-wrap:anywhere] [&_th]:[overflow-wrap:anywhere]">
              <caption className="sr-only">Resumen de {dayLabel(day.date)}</caption>
              <colgroup><col style={{ width: '31%' }} />{REPORT_TYPES.map(type => <col key={type} style={{ width: '23%' }} />)}</colgroup>
              <thead><tr><th scope="col" className="px-2 py-2 text-left">Estado</th>{REPORT_TYPES.map(type => <th key={type} scope="col" className="px-1 py-2 font-medium">{TYPE_LABELS[type]}</th>)}</tr></thead>
              <tbody>{REPORT_STATUSES.map(status => <tr key={status} className="border-t border-slate-100 dark:border-slate-800"><th scope="row" className={`px-2 py-1.5 text-left ${statusColor[status]}`}>{REPORT_LABELS[status]}</th>{REPORT_TYPES.map(type => <td key={type} className="px-1 py-1.5 tabular-nums">{day.future ? '—' : day.counts[status][type]}</td>)}</tr>)}
                <tr className="border-t border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800"><th scope="row" className="px-2 py-2 text-left">Backlog</th><td colSpan={3} className="px-1 py-2 font-bold">{day.future ? '—' : day.backlog}</td></tr>
                <tr className="border-t border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800"><th scope="row" className="px-2 py-2 text-left">OT levantadas</th><td colSpan={3} className="px-1 py-2 font-bold">{day.future ? '—' : day.items.length}</td></tr>
              </tbody>
            </table>
          </div>)}
        </div>
        </>}
        <p className="p-4 text-xs text-slate-500 dark:text-slate-400">Backlog: OT levantadas ese día que siguen pendientes, en proceso o pausadas. No incluye solicitudes de otros días. OT levantadas: total de solicitudes creadas ese día, incluidas las invalidadas. Los días futuros se muestran con —.</p>
      </section>
      <section className="space-y-4"><h2 className="text-xl font-bold">Resumen de solicitudes por día</h2>
        {report.days.map(day => <section key={day.date} className={panel}>
          <h3 className={`px-4 py-3 font-bold capitalize ${day.date === today ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200' : 'bg-slate-100 dark:bg-slate-800'}`}>{dayLabel(day.date)}{day.date === today ? ' · Hoy' : ''}<span className="ml-3 text-sm font-normal">{day.future ? 'Día por transcurrir' : `${day.items.length} OT`}</span></h3>
          {day.items.length === 0 ? <p className="p-4 text-sm text-slate-500 dark:text-slate-400">{day.future ? 'La actividad aparecerá cuando llegue este día.' : 'Sin solicitudes levantadas este día.'}</p> : <div className="w-full"><table className="w-full table-fixed text-left text-[10px] leading-snug xl:text-[11px] max-sm:block"><colgroup>{[8, 10, 6, 13, 8, 10, 10, 7, 4, 12, 12].map((width, index) => <col key={index} style={{ width: `${width}%` }} />)}</colgroup><thead className="max-sm:hidden"><tr>{['Folio', 'Fecha levantamiento', 'Zona', 'Equipo', 'Estado', 'Inicio', 'Finalizado', 'Tiempo reparación', '¿Paró?', 'Técnico asignado', 'Solicitante'].map(label => <th key={label} scope="col" className="px-1.5 py-2 font-semibold text-slate-500 [overflow-wrap:anywhere] dark:text-slate-400">{label}</th>)}</tr></thead><tbody className="max-sm:block">
            {day.items.map(order => { const ms = repairMs(order, now); const minutes = ms === null ? null : Math.floor(ms / 60000); return <tr key={order.id} className="border-t border-slate-100 align-top dark:border-slate-800 max-sm:grid max-sm:grid-cols-2 max-sm:gap-x-3 max-sm:p-3">
              {[
                ['Folio', <button type="button" aria-haspopup="dialog" aria-label={`Ver detalles de ${formatWorkOrderFolio(order.folio)}`} className="text-left font-mono font-bold text-emerald-700 hover:underline focus-visible:outline-emerald-600 dark:text-emerald-400" onClick={() => setSelectedOrder(order)}>{formatWorkOrderFolio(order.folio)}</button>],
                ['Fecha levantamiento', timestamp(order.created_at)],
                ['Zona', order.zone?.name || '—'],
                ['Equipo', order.asset?.name || '—'],
                ['Estado', <span className={`font-semibold ${statusColor[order.status]}`}>{REPORT_LABELS[order.status]}</span>],
                ['Inicio', timestamp(order.started_at)],
                ['Finalizado', timestamp(order.completed_at)],
                ['Tiempo reparación', minutes === null ? '—' : `${Math.floor(minutes / 60)} h ${minutes % 60} min`],
                ['¿Paró?', order.machine_stopped ? 'Sí' : 'No'],
                ['Técnico asignado', order.assigned_technicians?.map(tech => tech.name).join(', ') || 'Sin asignar'],
                ['Solicitante', order.requester_name || '—'],
              ].map(([label, value], index) => <td key={index} className="px-1.5 py-2 [overflow-wrap:anywhere] max-sm:block max-sm:min-w-0 max-sm:px-0 max-sm:text-xs">
                <span className="mb-0.5 block text-[10px] font-semibold text-slate-500 dark:text-slate-400 sm:hidden">{label}</span>{value}
              </td>)}
            </tr>; })}
          </tbody></table></div>}
        </section>)}
        <p className="text-xs text-slate-500 dark:text-slate-400">Tiempo de reparación: trabajo acumulado, excluyendo pausas; incluye el tramo activo de las OT en proceso.</p>
      </section>
      </>
    )}
    {selectedOrder && <ErrorBoundary>
      <WorkOrderDetailModal
        key={selectedOrder.id}
        workOrder={selectedOrder}
        isOpen
        onClose={() => setSelectedOrder(null)}
        onUpdate={async (id, changes) => {
          const result = await updateWorkOrder(id, changes);
          await load();
          return result;
        }}
      />
    </ErrorBoundary>}
  </div>;
}
