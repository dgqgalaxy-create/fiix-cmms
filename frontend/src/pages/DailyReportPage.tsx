import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, ClipboardCopy, Clock, Download, FileSpreadsheet,
  Loader2, MapPin, Moon, PauseCircle, RefreshCw, Save, Sun, Wrench, Package, StickyNote,
} from 'lucide-react';
import {
  getDailyReport, saveDailyReportCutoff, saveDailyReportNotes,
  type DailyReport, type DailyReportOrder, type ReportShift,
} from '../api/dailyReport';
import { useAuth } from '../context/AuthContext';
import { useBranding } from '../context/BrandingContext';
import { useSocketRefresh } from '../hooks/useSocketRefresh';
import { copyText } from '../utils/copyText';
import { formatTime } from '../utils/dateUtils';
import { downloadWorkbook } from '../utils/excelExport';
import { formatWorkOrderFolio } from '../utils/folio';
import {
  SHIFT_NAMES, STATUS_LABELS, TYPE_LABELS, assetName, attendedBy, buildDailyReportSheets, buildWhatsappText,
  failureCode, folio, formatMinutes, formatReportDay, formatReportMoment, groupByZone,
} from '../utils/dailyReport';

const buttonBase = 'inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-semibold disabled:opacity-40';
const button = `${buttonBase} border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800`;
const primary = `${buttonBase} border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700`;
const panel = 'rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900';

const addDays = (key: string, days: number) => {
  const [y, m, d] = key.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
};

const statusTone: Record<string, string> = {
  PENDIENTE: 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300',
  EN_PROCESO: 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300',
  EN_ESPERA: 'bg-orange-50 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300',
  FINALIZADO: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300',
  ANULADO: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
};

const StatusPill = ({ status, hold }: { status: string; hold?: string | null }) => (
  <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusTone[status] ?? statusTone.ANULADO}`}>
    {status === 'EN_ESPERA' && hold ? `En espera: ${hold}` : STATUS_LABELS[status] ?? status}
  </span>
);

const FolioLink = ({ order }: { order: { folio: number } }) => (
  <Link to={`/dashboard?folio=${order.folio}`} className="font-mono text-xs font-bold text-emerald-700 hover:underline dark:text-emerald-400">
    {folio(order)}
  </Link>
);

const Section = ({ icon, title, count, children }: { icon: ReactNode; title: string; count?: number; children: ReactNode }) => (
  <section className={`${panel} overflow-hidden`}>
    <h2 className="flex items-center gap-2 border-b border-slate-100 px-4 py-3 text-sm font-bold text-slate-800 dark:border-slate-800 dark:text-slate-100">
      <span className="text-emerald-600 dark:text-emerald-400">{icon}</span>
      {title}
      {count !== undefined && (
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">{count}</span>
      )}
    </h2>
    <div className="p-3 sm:p-4">{children}</div>
  </section>
);

/** Lista agrupada por zona (alfabético, «Sin zona» al final). Si nadie tiene zona, lista simple. */
function ZoneGroups<T extends { zone: string | null }>({ rows, render }: { rows: T[]; render: (row: T) => ReactNode }) {
  const groups = groupByZone(rows);
  if (groups.length === 1 && !groups[0].zone) return <ul className="space-y-2">{rows.map(render)}</ul>;
  return (
    <div className="space-y-3">
      {groups.map((group) => (
        <div key={group.label}>
          <h4 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
            <MapPin size={13} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>{group.label}</span>
            <span className="rounded-full bg-slate-100 px-1.5 text-[10px] font-bold tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">{group.rows.length}</span>
          </h4>
          <ul className="space-y-2">{group.rows.map(render)}</ul>
        </div>
      ))}
    </div>
  );
}

const Empty = ({ children }: { children: ReactNode }) => (
  <p className="py-2 text-sm text-slate-500 dark:text-slate-400">{children}</p>
);

const Tile = ({ label, value, detail, tone }: { label: string; value: string; detail?: string; tone?: 'rose' | 'emerald' | 'amber' | 'sky' }) => {
  const color = tone === 'rose' ? 'text-rose-600 dark:text-rose-400'
    : tone === 'emerald' ? 'text-emerald-600 dark:text-emerald-400'
    : tone === 'amber' ? 'text-amber-600 dark:text-amber-400'
    : tone === 'sky' ? 'text-sky-600 dark:text-sky-400'
    : 'text-slate-800 dark:text-slate-100';
  return (
    <div className={`${panel} p-3 sm:p-4`}>
      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">{label}</p>
      <p className={`mt-1 text-2xl font-extrabold tabular-nums sm:text-3xl ${color}`}>{value}</p>
      {detail && <p className="mt-1 text-[11px] leading-snug text-slate-500 dark:text-slate-400">{detail}</p>}
    </div>
  );
};

const OrderCard = ({ order, mode }: { order: DailyReportOrder; mode: 'failure' | 'completed' | 'pending' }) => (
  <li className={`rounded-xl border p-3 ${order.machine_stopped && mode !== 'completed' ? 'border-rose-200 bg-rose-50/50 dark:border-rose-900 dark:bg-rose-950/20' : 'border-slate-200 dark:border-slate-800'}`}>
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {mode === 'failure' && <span className="text-xs font-semibold tabular-nums text-slate-500">{formatTime(new Date(order.created_at))}</span>}
      {mode === 'completed' && order.completed_at && <span className="text-xs font-semibold tabular-nums text-slate-500">{formatReportMoment(order.completed_at)}</span>}
      <FolioLink order={order} />
      {mode !== 'failure' && <span className="text-[11px] font-semibold text-slate-500">{TYPE_LABELS[order.maintenance_type] ?? order.maintenance_type}</span>}
      {order.machine_stopped && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-700 dark:bg-rose-950 dark:text-rose-300">Máquina parada</span>}
      {order.priority === 'URGENTE' && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-600 dark:bg-rose-950/40 dark:text-rose-300">Urgente</span>}
      <span className="ml-auto"><StatusPill status={order.status} hold={order.hold_reason} /></span>
    </div>
    <p className="mt-1 text-sm font-semibold text-slate-800 dark:text-slate-100">{order.title}</p>
    <p className="text-xs text-slate-500 dark:text-slate-400">{assetName(order)}</p>
    <dl className="mt-1.5 grid gap-x-4 gap-y-0.5 text-xs text-slate-600 dark:text-slate-300 sm:grid-cols-2">
      {failureCode(order) && <div><dt className="mr-1 inline font-semibold">Falla:</dt><dd className="inline">{failureCode(order)}</dd></div>}
      <div><dt className="mr-1 inline font-semibold">{mode === 'pending' ? 'Asignada a:' : 'Atendió:'}</dt><dd className="inline">{attendedBy(order)}</dd></div>
      {mode === 'failure' && order.response_min !== null && <div><dt className="mr-1 inline font-semibold">Respuesta:</dt><dd className="inline">{formatMinutes(order.response_min)}</dd></div>}
      {order.work_min > 0 && <div><dt className="mr-1 inline font-semibold">Trabajo:</dt><dd className="inline">{formatMinutes(order.work_min)}</dd></div>}
      {mode === 'pending' && order.open_days !== null && <div><dt className="mr-1 inline font-semibold">Abierta:</dt><dd className="inline">{order.open_days === 0 ? 'Hoy' : `${order.open_days} d`}</dd></div>}
    </dl>
    {order.resolution_notes && mode !== 'pending' && (
      <p className="mt-1.5 rounded-lg bg-slate-50 px-2 py-1.5 text-xs text-slate-700 dark:bg-slate-800/60 dark:text-slate-200">
        <span className="mr-1 font-semibold">Qué se hizo:</span>{order.resolution_notes}
      </p>
    )}
  </li>
);

/** Informe diario: de la hora de corte de ayer a la de hoy, para la entrega de turno. */
export default function DailyReportPage() {
  const { user } = useAuth();
  const { companyName } = useBranding();
  const canEditNotes = user?.role === 'ADMINISTRADOR' || user?.role === 'GESTIONADOR';
  const isAdmin = user?.role === 'ADMINISTRADOR';
  const [date, setDate] = useState<string | null>(null);
  const [report, setReport] = useState<DailyReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [notesDirty, setNotesDirty] = useState(false);
  const [savingNotes, setSavingNotes] = useState(false);
  const [exporting, setExporting] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const notesDirtyRef = useRef(false);
  useEffect(() => {
    notesDirtyRef.current = notesDirty;
  }, [notesDirty]);

  const load = useCallback(async () => {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setLoading(true);
    setError('');
    try {
      const data = await getDailyReport(date ?? undefined, request.signal);
      if (request.signal.aborted) return;
      setReport(data);
      if (!notesDirtyRef.current) setNotesDraft(data.note?.notes ?? '');
    } catch (err) {
      if (request.signal.aborted) return;
      const message = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      setError(message ?? 'No se pudo cargar el informe. Verifica la conexión e intenta nuevamente.');
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }, [date]);

  useEffect(() => {
    // Carga el periodo elegido desde el servidor (estado de carga incluido).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    return () => controller.current?.abort();
  }, [load]);
  useSocketRefresh(['refresh_work_orders', 'work_order_updated'], load);

  const flash = (message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(''), 3500);
  };

  const changeDate = (next: string) => {
    if (notesDirty && !window.confirm('Tienes notas sin guardar. ¿Cambiar de día y descartarlas?')) return;
    setNotesDirty(false);
    setDate(next);
  };

  const shownDate = report?.date ?? date;
  const latest = report?.latest_date;
  // Se puede avanzar hasta el periodo en curso (el día siguiente al último cerrado).
  const canGoForward = Boolean(shownDate && latest && shownDate <= latest);

  const copyWhatsapp = async () => {
    if (!report) return;
    const ok = await copyText(buildWhatsappText(report));
    flash(ok ? 'Resumen copiado. Pégalo en el grupo de WhatsApp.' : 'No se pudo copiar. Intenta de nuevo.');
  };

  const downloadPdf = async () => {
    if (!report || exporting) return;
    setExporting(true);
    try {
      const { downloadDailyReportPdf } = await import('../utils/dailyReportPdf');
      downloadDailyReportPdf(report, companyName);
    } catch {
      flash('No se pudo generar el PDF. Intenta de nuevo.');
    } finally {
      setExporting(false);
    }
  };

  const downloadExcel = () => {
    if (!report) return;
    downloadWorkbook(`Informe-diario_${report.date}.xlsx`, buildDailyReportSheets(report));
  };

  const saveNotes = async () => {
    if (!report) return;
    setSavingNotes(true);
    try {
      const note = await saveDailyReportNotes(report.date, notesDraft);
      setReport({ ...report, note });
      setNotesDraft(note?.notes ?? '');
      setNotesDirty(false);
      flash('Notas guardadas.');
    } catch {
      flash('No se pudieron guardar las notas.');
    } finally {
      setSavingNotes(false);
    }
  };

  const changeCutoff = async (hour: number) => {
    try {
      await saveDailyReportCutoff(hour);
      flash(`Hora de corte: ${hour}:00`);
      void load();
    } catch {
      flash('No se pudo guardar la hora de corte.');
    }
  };

  const s = report?.summary;
  const failuresByShift = (shift: ReportShift) => report?.failures.filter((o) => o.created_shift === shift) ?? [];

  return (
    <div className="space-y-4 text-slate-800 dark:text-slate-100 sm:space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold sm:text-3xl">Informes</h1>
          <p className="mt-1 hidden text-sm text-slate-500 dark:text-slate-400 sm:block">
            Lo que pasó en los dos últimos turnos: fallas, paros, lo atendido y lo que queda pendiente.
          </p>
        </div>
        <div className="grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto">
          <button type="button" onClick={() => void copyWhatsapp()} disabled={!report || loading} className={`${primary} col-span-3 sm:col-span-1`}>
            <ClipboardCopy size={16} /> Copiar para WhatsApp
          </button>
          <button type="button" onClick={() => void downloadPdf()} disabled={!report || loading || exporting} className={button}>
            <Download size={16} /> {exporting ? 'PDF…' : 'PDF'}
          </button>
          <button type="button" onClick={downloadExcel} disabled={!report || loading} className={button}>
            <FileSpreadsheet size={16} /> Excel
          </button>
          <button type="button" onClick={() => void load()} disabled={loading} className={button} aria-label="Actualizar" title="Actualizar">
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1" aria-label="Tipo de informe">
        <span aria-current="page" className={`${primary} shrink-0 hover:bg-emerald-600`}>Diario</span>
        <Link to="/weekly-report" className={`${button} shrink-0`}>Semanal</Link>
        <Link to="/weekly-report?period=month" className={`${button} shrink-0`}>Mensual</Link>
        <Link to="/weekly-report?period=history" className={`${button} shrink-0`}>Histórico</Link>
      </div>

      <section className={`${panel} space-y-3 p-3 sm:p-4`}>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={button} onClick={() => shownDate && changeDate(addDays(shownDate, -1))} disabled={!shownDate} aria-label="Día anterior">
            <ChevronLeft size={18} />
          </button>
          <input
            type="date"
            aria-label="Día del informe"
            value={shownDate ?? ''}
            max={latest ? addDays(latest, 1) : undefined}
            onChange={(event) => event.target.value && changeDate(event.target.value)}
            className="min-w-[9.5rem] flex-1 rounded-xl border border-slate-200 bg-transparent px-2 py-2 text-sm sm:flex-none sm:px-3 dark:border-slate-700"
          />
          <button type="button" className={button} onClick={() => shownDate && changeDate(addDays(shownDate, 1))} disabled={!canGoForward} aria-label="Día siguiente">
            <ChevronRight size={18} />
          </button>
          <button type="button" className={`${button} w-full sm:w-auto`} onClick={() => changeDate('')} disabled={!date}>Último cerrado</button>
          {isAdmin && report && (
            <label className="ml-auto flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
              Hora de corte
              <select
                value={report.cutoff_hour}
                onChange={(event) => void changeCutoff(Number(event.target.value))}
                className="rounded-lg border border-slate-200 bg-transparent px-2 py-1.5 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{`${h}:00`}</option>)}
              </select>
            </label>
          )}
        </div>
        {report && (
          <div>
            <p className="font-semibold">{formatReportDay(report.date)}</p>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {`Del ${formatReportMoment(report.window.start)} al ${formatReportMoment(report.window.end)}`}
              {report.in_progress && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:bg-amber-950 dark:text-amber-300">Periodo en curso</span>}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              {`Turno de día: ${report.shifts.DIA} · Turno de noche: ${report.shifts.NOCHE} · Hora de planta`}
            </p>
          </div>
        )}
      </section>

      {notice && <p role="status" className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">{notice}</p>}
      {error && <div role="alert" className="flex items-center gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950 dark:text-rose-200"><AlertTriangle size={16} />{error}</div>}
      {!report && loading && (
        <div className="flex items-center justify-center py-16 text-slate-400"><Loader2 className="mr-2 animate-spin" size={18} /> Cargando informe…</div>
      )}

      {report && s && (
        <>
          <div className="grid grid-cols-2 gap-2.5 sm:gap-4 xl:grid-cols-4">
            <Tile label="Fallas reportadas" value={String(s.failures)} tone={s.failures ? 'rose' : 'emerald'}
              detail={`Día ${s.failures_by_shift.DIA} · Noche ${s.failures_by_shift.NOCHE}${s.failures_still_open ? ` · ${s.failures_still_open} siguen abiertas` : ''}`} />
            <Tile label="OT finalizadas" value={String(s.completed)} tone="emerald"
              detail={`${s.completed_by_type.CORRECTIVO} correctivas · ${s.completed_by_type.PREVENTIVO} preventivas · ${s.completed_by_type.SERVICIO} servicios`} />
            <Tile label="Paros" value={s.downtime_events ? formatMinutes(s.downtime_minutes) : '0'} tone={s.still_down ? 'rose' : s.downtime_events ? 'amber' : 'emerald'}
              detail={`${s.downtime_events} evento(s)${s.still_down ? ` · ${s.still_down} sigue(n) parado(s)` : ''}`} />
            <Tile label="Pendientes" value={String(s.pending)} tone={s.pending ? 'sky' : 'emerald'} detail="Pasan al siguiente turno" />
          </div>

          {report.downtimes.length > 0 && (
            <Section icon={<PauseCircle size={16} />} title="Paros de equipo" count={report.downtimes.length}>
              <ZoneGroups
                rows={report.downtimes}
                render={(d) => (
                  <li key={d.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border p-3 text-sm ${d.still_down ? 'border-rose-200 bg-rose-50/60 dark:border-rose-900 dark:bg-rose-950/20' : 'border-slate-200 dark:border-slate-800'}`}>
                    <span className="font-semibold">{d.asset?.name ?? 'Equipo'}</span>
                    <span className="text-xs text-slate-600 dark:text-slate-300">
                      {formatReportMoment(d.started_at)} → {d.ended_at ? formatReportMoment(d.ended_at) : <strong className="text-rose-700 dark:text-rose-300">sigue parado</strong>}
                    </span>
                    <span className="text-xs font-semibold tabular-nums">{formatMinutes(d.total_minutes)}</span>
                    {d.work_order && <FolioLink order={d.work_order} />}
                    {d.reason && <span className="w-full text-xs text-slate-500 dark:text-slate-400">{d.reason}</span>}
                  </li>
                )}
              />
            </Section>
          )}

          <Section icon={<AlertTriangle size={16} />} title="Fallas del periodo" count={report.failures.length}>
            {report.failures.length === 0 ? <Empty>Sin fallas reportadas en el periodo.</Empty> : (
              <div className="space-y-4">
                {(['DIA', 'NOCHE'] as const).map((shift) => {
                  const rows = failuresByShift(shift);
                  return (
                    <div key={shift}>
                      <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {shift === 'DIA' ? <Sun size={14} /> : <Moon size={14} />}
                        <span>{`${SHIFT_NAMES[shift]} · ${report.shifts[shift]} · ${rows.length}`}</span>
                      </h3>
                      {rows.length === 0 ? <Empty>Sin fallas en este turno.</Empty> : (
                        <ZoneGroups rows={rows} render={(o) => <OrderCard key={o.id} order={o} mode="failure" />} />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Section>

          <Section icon={<CheckCircle2 size={16} />} title="Atendido (OT finalizadas)" count={report.completed.length}>
            {report.completed.length === 0 ? <Empty>Ninguna OT finalizada en el periodo.</Empty> : (
              <ZoneGroups rows={report.completed} render={(o) => <OrderCard key={o.id} order={o} mode="completed" />} />
            )}
          </Section>

          <Section icon={<Clock size={16} />} title="Pendientes para el siguiente turno" count={report.pending.length}>
            {report.pending.length === 0 ? <Empty>Sin pendientes.</Empty> : (
              <>
                <p className="mb-2 text-[11px] text-slate-500 dark:text-slate-400">
                  Órdenes abiertas levantadas o trabajadas en el periodo, y las correctivas, urgentes o con máquina parada que siguen abiertas.
                </p>
                <ZoneGroups rows={report.pending} render={(o) => <OrderCard key={o.id} order={o} mode="pending" />} />
              </>
            )}
          </Section>

          {report.parts && (
            <Section icon={<Package size={16} />} title="Refacciones usadas" count={report.parts.length}>
              {report.parts.length === 0 ? <Empty>No hubo salidas de inventario en el periodo.</Empty> : (
                <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
                  {report.parts.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2">
                      <span className="font-mono text-xs text-slate-500">{p.code}</span>
                      <span className="min-w-0 flex-1 font-medium">{p.name}</span>
                      <span className="font-semibold tabular-nums">{p.quantity} {p.uom}</span>
                      {p.work_orders.length > 0 && (
                        <span className="w-full text-xs text-slate-500 sm:w-auto">
                          {p.work_orders.map((f) => formatWorkOrderFolio(f)).join(', ')}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          )}

          <Section icon={<StickyNote size={16} />} title="Notas del supervisor">
            <p className="mb-2 text-[11px] text-slate-500 dark:text-slate-400">
              Lo que llegó por WhatsApp u otro medio y no tiene OT. Se guarda con el informe de este día y sale en el PDF, el Excel y el resumen para WhatsApp.
            </p>
            {canEditNotes ? (
              <>
                <textarea
                  value={notesDraft}
                  onChange={(event) => { setNotesDraft(event.target.value); setNotesDirty(true); }}
                  rows={5}
                  maxLength={8000}
                  placeholder="Ej.: Producción reporta ruido en L3, se revisará en el turno de día."
                  className="w-full rounded-xl border border-slate-200 bg-transparent p-3 text-sm dark:border-slate-700"
                />
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => void saveNotes()} disabled={!notesDirty || savingNotes} className={primary}>
                    {savingNotes ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Guardar notas
                  </button>
                  {report.note && (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {`Guardado por ${report.note.updated_by_name ?? '—'} · ${formatReportMoment(report.note.updated_at)}`}
                    </span>
                  )}
                </div>
              </>
            ) : report.note?.notes ? (
              <p className="whitespace-pre-wrap text-sm">{report.note.notes}</p>
            ) : (
              <Empty>Sin notas.</Empty>
            )}
          </Section>

          <p className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <Wrench size={12} className="shrink-0" />
            <span>Para que una falla aparezca aquí, regístrala como OT correctiva (o marca «máquina parada»).</span>
            <span>{`Generado: ${formatReportMoment(report.generated_at)}`}</span>
          </p>
        </>
      )}
    </div>
  );
}
