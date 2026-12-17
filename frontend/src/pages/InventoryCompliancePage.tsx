import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ClipboardX,
  Download,
  HelpCircle,
  Loader2,
  PackageCheck,
  PackageMinus,
  RefreshCw,
  Search,
  ShieldAlert,
  UserX,
} from 'lucide-react';
import jsPDF from 'jspdf';
import * as XLSX from 'xlsx';
import {
  getInventoryCompliance,
  type ComplianceReport,
  type ComplianceRow,
  type ComplianceStatus,
} from '../api/stats';
import { useAuth } from '../context/AuthContext';
import { formatCurrency } from '../utils/currency';
import { formatDate, formatDateTime } from '../utils/dateUtils';
import { formatWorkOrderFolio } from '../utils/folio';
import { localizePdf, localizeRows, tx } from '../i18n/exportText';
import { useModuleEnabled } from '../hooks/useFeatures';

const PERIODS = [
  { value: 7, label: '7 días' },
  { value: 14, label: '14 días' },
  { value: 30, label: '30 días' },
  { value: 90, label: '90 días' },
];

type Filter = 'all' | 'red' | 'amber' | 'green' | 'gray';

const STATUS_META: Record<ComplianceStatus, { label: string; dot: string; pill: string }> = {
  red: {
    label: 'No registra',
    dot: 'bg-rose-500',
    pill: 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:ring-rose-900',
  },
  amber: {
    label: 'Revisar',
    dot: 'bg-amber-500',
    pill: 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-900',
  },
  green: {
    label: 'Registra',
    dot: 'bg-emerald-500',
    pill: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-900',
  },
  idle: {
    label: 'Sin actividad',
    dot: 'bg-slate-400',
    pill: 'bg-slate-100 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700',
  },
  absent: {
    label: 'Ausente',
    dot: 'bg-slate-400',
    pill: 'bg-slate-100 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700',
  },
};

const ABSENCE_LABELS: Record<string, string> = {
  V: 'Vacaciones',
  I: 'Incapacidad',
  F: 'Falta',
  PSG: 'Permiso',
  X: 'Descanso/festivo',
};

const MAINTENANCE_LABELS: Record<string, string> = {
  CORRECTIVO: 'Correctivo',
  PREVENTIVO: 'Preventivo',
  SERVICIO: 'Servicio',
};

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const formatPct = (value: number | null) => (value === null ? '—' : `${Math.round(value)} %`);
const roleLabel = (role: string) => (role === 'GESTIONADOR' ? 'Gestionador' : 'Técnico');

const sinceLabel = (days: number | null): string => {
  if (days === null) return 'Nunca';
  if (days === 0) return 'Hoy';
  if (days === 1) return 'Ayer';
  return `Hace ${days} días`;
};

const sinceColor = (days: number | null): string => {
  if (days === null || days > 14) return 'text-rose-600 dark:text-rose-400';
  if (days > 7) return 'text-amber-600 dark:text-amber-400';
  return 'text-slate-600 dark:text-slate-300';
};

const coverageBarColor = (status: ComplianceStatus): string =>
  status === 'red' ? 'bg-rose-500' : status === 'amber' ? 'bg-amber-500' : status === 'green' ? 'bg-emerald-500' : 'bg-slate-400';

function StatusPill({ status }: { status: ComplianceStatus }) {
  const meta = STATUS_META[status];
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ${meta.pill}`}>
      <span className={`h-2 w-2 rounded-full ${meta.dot}`} />
      {meta.label}
    </span>
  );
}

/** Barra de cobertura con una marca en la cobertura del equipo. */
function CoverageBar({ row, teamPct }: { row: ComplianceRow; teamPct: number | null }) {
  if (row.coverage_pct === null) return <span className="text-xs text-slate-400">—</span>;
  return (
    <div className="flex items-center gap-2">
      <div className="relative h-2 w-24 overflow-visible rounded-full bg-slate-100 dark:bg-slate-800">
        <div
          className={`h-full rounded-full ${coverageBarColor(row.status)}`}
          style={{ width: `${Math.min(100, row.coverage_pct)}%` }}
        />
        {teamPct !== null && (
          <span
            className="absolute -top-1 h-4 w-0.5 rounded bg-slate-700 dark:bg-slate-200"
            style={{ left: `calc(${Math.min(100, teamPct)}% - 1px)` }}
            title={`Equipo: ${Math.round(teamPct)} %`}
          />
        )}
      </div>
      <span className="w-10 text-right text-xs font-bold tabular-nums text-slate-700 dark:text-slate-200">
        {formatPct(row.coverage_pct)}
      </span>
    </div>
  );
}

function SummaryCard({
  icon,
  title,
  value,
  hint,
  tone = 'slate',
}: {
  icon: ReactNode;
  title: string;
  value: ReactNode;
  hint: ReactNode;
  tone?: 'slate' | 'rose' | 'emerald';
}) {
  const valueColor =
    tone === 'rose'
      ? 'text-rose-600 dark:text-rose-400'
      : tone === 'emerald'
        ? 'text-emerald-600 dark:text-emerald-400'
        : 'text-slate-900 dark:text-white';
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">
        {icon} {title}
      </div>
      <div className={`mt-1 text-2xl font-black ${valueColor}`}>{value}</div>
      <div className="mt-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">{hint}</div>
    </div>
  );
}

function RowDetail({ row }: { row: ComplianceRow }) {
  const absences = Object.entries(row.absences).filter(([, days]) => days > 0);
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900 lg:col-span-1">
        <p className="mb-2 text-[10px] font-black uppercase tracking-wide text-slate-500">Resumen</p>
        <p className="mb-3 text-[12.5px] font-semibold leading-snug text-slate-700 dark:text-slate-200">{row.status_reason}</p>
        <dl className="space-y-1.5 text-[12px] text-slate-600 dark:text-slate-300">
          <div className="flex justify-between gap-2">
            <dt>Días trabajados (Horarios)</dt>
            <dd className="font-bold tabular-nums">{row.has_schedule ? row.days_worked : 'Sin horario'}</dd>
          </div>
          {absences.length > 0 && (
            <div className="flex justify-between gap-2">
              <dt>Ausencias</dt>
              <dd className="text-right font-bold">
                {absences.map(([code, days]) => `${ABSENCE_LABELS[code] ?? code}: ${days}`).join(' · ')}
              </dd>
            </div>
          )}
          <div className="flex justify-between gap-2">
            <dt>Días con alguna salida</dt>
            <dd className="font-bold tabular-nums">{row.days_with_outs}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt>Salidas ligadas a OT</dt>
            <dd className="font-bold tabular-nums">{row.outs_with_order} de {row.outs}</dd>
          </div>
          {row.orders_covered_by_others > 0 && (
            <div className="flex justify-between gap-2">
              <dt title="OT de esta persona cuya salida registró alguien más (por ejemplo, el supervisor)">Sus OT con salida capturada por otro</dt>
              <dd className="font-bold tabular-nums">{row.orders_covered_by_others}</dd>
            </div>
          )}
          <div className="flex justify-between gap-2">
            <dt title="Salidas que capturó en OT donde no estaba asignado">Salidas que capturó para otros</dt>
            <dd className="font-bold tabular-nums">{row.outs_for_others}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt>Salidas importadas de Sheets</dt>
            <dd className="font-bold tabular-nums">{row.outs_imported}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt>Entradas registradas</dt>
            <dd className="font-bold tabular-nums">{row.ins}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt>Último movimiento (cualquiera)</dt>
            <dd className="font-bold">{row.last_movement_at ? formatDateTime(row.last_movement_at) : 'Nunca'}</dd>
          </div>
        </dl>
      </div>

      <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
        <p className="mb-2 flex items-center justify-between text-[10px] font-black uppercase tracking-wide text-slate-500">
          <span>OT cerradas sin salida ({row.orders_without_outs})</span>
          {row.orders_without_outs > row.missing_orders.length && (
            <span className="font-semibold normal-case tracking-normal">mostrando {row.missing_orders.length}</span>
          )}
        </p>
        {row.missing_orders.length === 0 ? (
          <p className="text-[12px] text-emerald-600 dark:text-emerald-400">Todas sus OT cerradas tienen salida registrada.</p>
        ) : (
          <ul className="max-h-72 space-y-1 overflow-y-auto pr-1">
            {row.missing_orders.map((order) => (
              <li key={order.id}>
                <Link
                  to={`/dashboard?wo=${order.id}`}
                  className="group flex items-start justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                  title="Abrir la orden"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[12px] font-bold text-slate-800 dark:text-slate-100">
                      {formatWorkOrderFolio(order.folio)} · {order.title}
                    </span>
                    <span className="block truncate text-[11px] text-slate-500">
                      {order.asset_name ?? 'Sin activo'} · {MAINTENANCE_LABELS[order.maintenance_type] ?? order.maintenance_type} ·{' '}
                      cerrada {formatDate(order.completed_at)}
                    </span>
                  </span>
                  <ArrowUpRight size={13} className="mt-0.5 shrink-0 text-slate-300 group-hover:text-slate-600" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
        <p className="mb-2 text-[10px] font-black uppercase tracking-wide text-slate-500">
          Últimas salidas del periodo ({row.outs})
        </p>
        {row.recent_outs.length === 0 ? (
          <p className="text-[12px] text-slate-500">No registró salidas en el periodo.</p>
        ) : (
          <ul className="max-h-72 space-y-1 overflow-y-auto pr-1">
            {row.recent_outs.map((out) => (
              <li key={out.id} className="rounded-lg px-2 py-1.5 text-[12px] hover:bg-slate-50 dark:hover:bg-slate-800">
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 truncate font-bold text-slate-800 dark:text-slate-100">
                    {out.quantity} × {out.item_name ?? 'Repuesto'}
                  </span>
                  <span className="shrink-0 tabular-nums text-slate-500">{formatCurrency(out.value)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                  <span>{formatDateTime(out.created_at)}</span>
                  {out.work_order_id && out.work_order_folio !== null ? (
                    <Link to={`/dashboard?wo=${out.work_order_id}`} className="font-semibold text-emerald-700 hover:underline dark:text-emerald-400">
                      {formatWorkOrderFolio(out.work_order_folio)}
                    </Link>
                  ) : (
                    <span className="font-semibold text-amber-600 dark:text-amber-400">sin OT</span>
                  )}
                  {out.imported && (
                    <span className="rounded bg-sky-100 px-1 text-[10px] font-bold text-sky-700 dark:bg-sky-950/50 dark:text-sky-300">
                      importada
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function InventoryCompliancePage() {
  const { user } = useAuth();
  const rosterOn = useModuleEnabled('roster');
  const isAdmin = user?.role === 'ADMINISTRADOR';
  const [searchParams, setSearchParams] = useSearchParams();

  const customFrom = searchParams.get('from');
  const customTo = searchParams.get('to');
  const isCustom = Boolean(customFrom && customTo);
  const periodParam = Number(searchParams.get('period') ?? '30');
  const period = PERIODS.some((option) => option.value === periodParam) ? periodParam : 30;
  const filter = (searchParams.get('status') as Filter) || 'all';

  const [draftFrom, setDraftFrom] = useState(() => customFrom ?? isoDay(new Date(Date.now() - 30 * 86400000)));
  const [draftTo, setDraftTo] = useState(() => customTo ?? isoDay(new Date()));
  const [search, setSearch] = useState('');
  const [report, setReport] = useState<ComplianceReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);

  // Cada consulta tiene una clave (periodo + recargas). «Cargando» = la última respuesta
  // recibida no corresponde a la clave actual. Las respuestas viejas se descartan.
  const [reloadTick, setReloadTick] = useState(0);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const requestKey = `${isCustom ? `${customFrom}|${customTo}` : `p${period}`}#${reloadTick}`;
  const loading = isAdmin && loadedKey !== requestKey;

  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    getInventoryCompliance(isCustom ? { from: customFrom!, to: customTo! } : { period })
      .then((data) => {
        if (cancelled) return;
        setReport(data);
        setError(null);
        setLoadedKey(requestKey);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
        setError(message || 'No se pudo cargar el registro de salidas.');
        setLoadedKey(requestKey);
      });
    return () => {
      cancelled = true;
    };
  }, [isAdmin, isCustom, customFrom, customTo, period, requestKey]);

  const load = () => setReloadTick((tick) => tick + 1);

  const updateParams = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    setSearchParams(next, { replace: true });
  };

  const rows = useMemo(() => report?.rows ?? [], [report]);
  const visibleRows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (term && !row.name.toLowerCase().includes(term)) return false;
      if (filter === 'all') return true;
      if (filter === 'gray') return row.status === 'idle' || row.status === 'absent';
      return row.status === filter;
    });
  }, [rows, search, filter]);

  const periodLabel = report ? `${formatDate(report.from)} — ${formatDate(report.to)}` : 'Cargando periodo…';
  const fileStamp = report ? `${report.from.slice(0, 10)}_${report.to.slice(0, 10)}` : isoDay(new Date());

  const exportRows = useMemo(
    () =>
      rows.map((row) => ({
        Persona: row.name,
        Rol: roleLabel(row.role),
        Estado: STATUS_META[row.status].label,
        Motivo: row.status_reason,
        'Días trabajados': row.has_schedule ? row.days_worked : '',
        'Días de ausencia': row.days_absent,
        'OT cerradas': row.orders_closed,
        'OT con salida': row.orders_with_outs,
        'OT sin salida': row.orders_without_outs,
        'Cobertura (%)': row.coverage_pct ?? '',
        'Salidas': row.outs,
        'Salidas sin OT': row.outs_without_order,
        'Valor de salidas': row.outs_value,
        'Capturadas por otra persona': row.outs_for_others,
        'Salidas importadas': row.outs_imported,
        'Entradas': row.ins,
        'Última salida': row.last_out_at ? formatDateTime(row.last_out_at) : 'Nunca',
      })),
    [rows]
  );

  const handleExportExcel = () => {
    if (!report || !exportRows.length) return;
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(localizeRows(exportRows)), tx('Por persona'));
    const missing = rows.flatMap((row) =>
      row.missing_orders.map((order) => ({
        Persona: row.name,
        Folio: formatWorkOrderFolio(order.folio),
        Orden: order.title,
        Activo: order.asset_name ?? '',
        Tipo: MAINTENANCE_LABELS[order.maintenance_type] ?? order.maintenance_type,
        Cerrada: formatDateTime(order.completed_at),
      }))
    );
    if (missing.length) XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(localizeRows(missing)), tx('OT sin salida'));
    XLSX.writeFile(book, `registro-salidas-${fileStamp}.xlsx`);
  };

  const handleExportPdf = () => {
    if (!report) return;
    const doc = localizePdf(new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' }));
    doc.setFontSize(15);
    doc.text('Registro de salidas de inventario por persona', 12, 14);
    doc.setFontSize(9);
    doc.setTextColor(110);
    doc.text(
      `Periodo: ${periodLabel} · Cobertura del equipo: ${formatPct(report.summary.team_coverage_pct)} · ` +
        `${report.summary.orders_without_outs} OT cerradas sin salida`,
      12,
      20
    );
    const columns = [
      { label: 'Persona', width: 60 },
      { label: 'Estado', width: 26 },
      { label: 'OT', width: 14 },
      { label: 'Con salida', width: 22 },
      { label: 'Sin salida', width: 22 },
      { label: 'Cobertura', width: 22 },
      { label: 'Salidas', width: 18 },
      { label: 'Sin OT', width: 16 },
      { label: 'Valor', width: 30 },
      { label: 'Última salida', width: 40 },
    ];
    let y = 28;
    const header = () => {
      doc.setFontSize(8);
      doc.setTextColor(30);
      let x = 12;
      for (const column of columns) {
        doc.text(column.label, x, y);
        x += column.width;
      }
      y += 2;
      doc.setDrawColor(220);
      doc.line(12, y, 285, y);
      y += 5;
    };
    header();
    for (const row of rows) {
      if (y > 190) {
        doc.addPage();
        y = 20;
        header();
      }
      const values = [
        row.name.slice(0, 40),
        STATUS_META[row.status].label,
        String(row.orders_closed),
        String(row.orders_with_outs),
        String(row.orders_without_outs),
        formatPct(row.coverage_pct),
        String(row.outs),
        String(row.outs_without_order),
        formatCurrency(row.outs_value),
        sinceLabel(row.days_since_last_out),
      ];
      let x = 12;
      values.forEach((value, index) => {
        doc.text(value, x, y);
        x += columns[index].width;
      });
      y += 5;
    }
    doc.setFontSize(7);
    doc.setTextColor(140);
    doc.text(
      `Generado ${formatDateTime(report.generated_at)} · Rojo: cobertura < ${Math.round(report.rules.red_ratio * 100)} % de la del equipo · ` +
        `Ámbar: < ${Math.round(report.rules.amber_ratio * 100)} % · Mínimo ${report.rules.min_orders} OT para juzgar`,
      12,
      Math.min(y + 4, 205)
    );
    doc.save(`registro-salidas-${fileStamp}.pdf`);
  };

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-xl p-6">
        <div className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
          <ShieldAlert size={18} className="mt-0.5 shrink-0" />
          Este tablero solo está disponible para el administrador.
        </div>
      </div>
    );
  }

  const summary = report?.summary;
  const outsiders = report?.data_quality.outsiders ?? [];
  const suspicious = outsiders.filter((item) => item.likely_auto_created);
  const filterOptions: Array<{ key: Filter; label: string; count: number | null }> = [
    { key: 'all', label: 'Todos', count: summary?.people ?? null },
    { key: 'red', label: 'No registra', count: summary?.red ?? null },
    { key: 'amber', label: 'Revisar', count: summary?.amber ?? null },
    { key: 'green', label: 'Registra', count: summary?.green ?? null },
    { key: 'gray', label: 'Ausentes / sin actividad', count: summary ? summary.idle + summary.absent : null },
  ];

  const buttonClass =
    'inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-[11px] font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300';

  return (
    <div className="mx-auto max-w-[1500px] space-y-4 p-3 sm:p-5">
      {/* Encabezado */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-black tracking-tight text-slate-900 dark:text-white sm:text-2xl">
            <PackageCheck className="text-emerald-600" size={26} /> Registro de salidas
          </h1>
          <p className="hidden sm:block mt-1 max-w-3xl text-xs text-slate-500 dark:text-slate-400 sm:text-sm">
            Quién registra el consumo de refacciones y quién no, comparando las salidas con las órdenes que cada persona cerró.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900">
            {PERIODS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => updateParams({ period: String(option.value), from: null, to: null })}
                className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                  !isCustom && period === option.value
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          <form
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-0.5 pl-2 dark:border-slate-700 dark:bg-slate-900"
            onSubmit={(event) => {
              event.preventDefault();
              if (draftFrom && draftTo) updateParams({ from: draftFrom, to: draftTo, period: null });
            }}
          >
            <input
              type="date"
              value={draftFrom}
              max={draftTo}
              onChange={(event) => setDraftFrom(event.target.value)}
              className="bg-transparent text-[11px] text-slate-600 outline-none dark:text-slate-300"
              aria-label="Desde"
            />
            <span className="text-[11px] text-slate-400">a</span>
            <input
              type="date"
              value={draftTo}
              min={draftFrom}
              onChange={(event) => setDraftTo(event.target.value)}
              className="bg-transparent text-[11px] text-slate-600 outline-none dark:text-slate-300"
              aria-label="Hasta"
            />
            <button
              type="submit"
              className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold ${
                isCustom ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              Aplicar
            </button>
          </form>
          <button type="button" onClick={() => void load()} className={buttonClass} title="Recalcular">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
          </button>
          <button type="button" onClick={handleExportExcel} className={buttonClass} disabled={!report}>
            <Download size={14} /> Excel
          </button>
          <button type="button" onClick={handleExportPdf} className={buttonClass} disabled={!report}>
            <Download size={14} /> PDF
          </button>
          <button
            type="button"
            onClick={() => setShowHelp((value) => !value)}
            className={buttonClass}
            aria-expanded={showHelp}
          >
            <HelpCircle size={14} /> ¿Cómo se calcula?
          </button>
        </div>
      </div>

      {showHelp && report && (
        <div className="rounded-2xl border border-sky-200 bg-sky-50 p-4 text-[12.5px] leading-relaxed text-sky-900 dark:border-sky-900/50 dark:bg-sky-950/30 dark:text-sky-200">
          <p className="mb-2 font-bold">Cómo se decide el color de cada persona</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              Se toman las <b>OT finalizadas en el periodo</b> donde la persona estaba asignada y se revisa si cada una tiene al menos una{' '}
              <b>salida de inventario ligada</b>. Si otra persona (por ejemplo, el supervisor) capturó la salida, la OT cuenta como registrada.
            </li>
            <li>
              <b>Cobertura</b> = OT con salida ÷ OT cerradas. No todas las OT llevan refacción, así que se compara contra la{' '}
              <b>cobertura del equipo</b> (la marca negra en la barra), no contra un 100 %.
            </li>
            <li>
              <span className="font-bold text-rose-700 dark:text-rose-300">No registra</span>: {report.rules.min_orders} o más OT cerradas y ninguna con salida,
              o cobertura menor al {Math.round(report.rules.red_ratio * 100)} % de la del equipo.
            </li>
            <li>
              <span className="font-bold text-amber-700 dark:text-amber-300">Revisar</span>: cobertura menor al {Math.round(report.rules.amber_ratio * 100)} % de la
              del equipo, o pocas OT (menos de {report.rules.min_orders}) y ninguna con salida.
            </li>
            <li>
              <span className="font-bold text-emerald-700 dark:text-emerald-300">Registra</span>: cobertura similar o mayor a la del equipo.
            </li>
            <li>
              <b>Ausente</b>: según Horarios no trabajó en el periodo (vacaciones, incapacidad, falta o permiso). <b>Sin actividad</b>: no cerró OT ni registró
              salidas, así que no hay nada que comparar.
            </li>
            <li>
              Se evalúa a los usuarios activos con rol Técnico o Gestionador. Las salidas cuentan tanto las capturadas en la app como las importadas de Sheets.
            </li>
          </ul>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" /> {error}
        </div>
      )}

      {/* Tarjetas de resumen */}
      {summary && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <SummaryCard
            icon={<PackageCheck size={14} />}
            title="Cobertura del equipo"
            value={formatPct(summary.team_coverage_pct)}
            hint={`${summary.orders_with_outs} de ${summary.orders_closed} OT cerradas tienen salida registrada`}
            tone="emerald"
          />
          <SummaryCard
            icon={<ShieldAlert size={14} />}
            title="Semáforo"
            value={
              <div className="flex items-center gap-3 text-lg">
                {(['red', 'amber', 'green'] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => updateParams({ status })}
                    className="flex items-center gap-1 hover:opacity-80"
                    title={STATUS_META[status].label}
                  >
                    <span className={`h-3 w-3 rounded-full ${STATUS_META[status].dot}`} /> {summary[status]}
                  </button>
                ))}
              </div>
            }
            hint={`${summary.absent} ausente(s) · ${summary.idle} sin actividad`}
          />
          <SummaryCard
            icon={<ClipboardX size={14} />}
            title="OT cerradas sin salida"
            value={summary.orders_without_outs}
            hint="Abre a cada persona para ver cuáles son"
            tone={summary.orders_without_outs > 0 ? 'rose' : 'slate'}
          />
          <SummaryCard
            icon={<PackageMinus size={14} />}
            title="Salidas registradas"
            value={summary.outs}
            hint={
              <>
                {formatCurrency(summary.outs_value)} · {summary.outs_without_order} sin OT ligada
                {report?.data_quality.outs_without_order_pct !== null && report?.data_quality.outs_without_order_pct !== undefined
                  ? ` (${formatPct(report.data_quality.outs_without_order_pct)})`
                  : ''}
              </>
            }
          />
        </div>
      )}

      {/* Avisos de calidad del dato */}
      {report && report.data_quality.people_without_schedule > 0 && (
        <div className="rounded-2xl border border-sky-200 bg-sky-50 px-4 py-2 text-[12px] text-sky-800 dark:border-sky-900/50 dark:bg-sky-950/30 dark:text-sky-300">
          {report.data_quality.people_without_schedule} persona(s) no tienen horario en el periodo: no se pueden distinguir sus vacaciones o
          incapacidades.{rosterOn && <> Captúralo en <Link to="/roster" className="font-bold underline">Horarios</Link>.</>}
        </div>
      )}
      {suspicious.length > 0 && (
        <div className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-[12.5px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          <UserX size={18} className="mt-0.5 shrink-0" />
          <span>
            Hay {suspicious.length} usuario(s) creados automáticamente por la importación de Sheets con movimientos en el periodo
            ({suspicious.map((item) => item.email).join(', ')}). Suele ser un correo mal escrito: esas salidas no se le cuentan a la persona real.
            Revisa la tabla «Movimientos fuera del equipo» al final.
          </span>
        </div>
      )}

      {/* Tabla principal */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1.5">
            {filterOptions.map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => updateParams({ status: option.key === 'all' ? null : option.key })}
                className={`rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${
                  filter === option.key
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {option.label}
                {option.count !== null ? ` (${option.count})` : ''}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden items-center gap-1.5 text-[11px] font-semibold text-slate-500 md:flex">
              <CalendarDays size={13} /> {periodLabel}
            </span>
            <label className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-2 py-1.5 dark:border-slate-700">
              <Search size={13} className="text-slate-400" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Buscar persona"
                className="w-36 bg-transparent text-[12px] outline-none dark:text-slate-200"
              />
            </label>
          </div>
        </div>

        {/* Celular: tarjetas en lugar de tabla. */}
        <div className="divide-y divide-slate-100 md:hidden dark:divide-slate-800">
          {loading && !report && (
            <div className="px-4 py-10 text-center text-sm text-slate-500">
              <Loader2 className="mx-auto mb-2 animate-spin text-emerald-600" size={20} /> Calculando…
            </div>
          )}
          {report && visibleRows.length === 0 && (
            <div className="px-4 py-10 text-center text-sm text-slate-500">
              {rows.length === 0 ? 'No hay técnicos ni gestionadores activos.' : 'Nadie coincide con el filtro o la búsqueda.'}
            </div>
          )}
          {visibleRows.map((row) => {
            const isOpen = expanded === row.user_id;
            return (
              <div key={row.user_id} className="px-3 py-3">
                <button
                  type="button"
                  onClick={() => setExpanded(isOpen ? null : row.user_id)}
                  className="w-full text-left"
                  aria-expanded={isOpen}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-bold text-slate-800 dark:text-slate-100">{row.name}</span>
                      <span className="block text-[11px] text-slate-500">
                        {roleLabel(row.role)}
                        {row.has_schedule ? ` · ${row.days_worked} día(s) trabajados` : ' · sin horario'}
                      </span>
                    </span>
                    <StatusPill status={row.status} />
                  </div>
                  <p className="mt-1.5 text-[12px] leading-snug text-slate-600 dark:text-slate-300">{row.status_reason}</p>
                  <div className="mt-2 grid grid-cols-4 gap-2 text-center">
                    {[
                      ['OT cerradas', String(row.orders_closed), ''],
                      ['Sin salida', String(row.orders_without_outs), row.orders_without_outs > 0 ? 'text-rose-600 dark:text-rose-400' : ''],
                      ['Cobertura', formatPct(row.coverage_pct), ''],
                      ['Salidas', String(row.outs), ''],
                    ].map(([label, value, color]) => (
                      <div key={label} className="rounded-lg bg-slate-50 px-1 py-1.5 dark:bg-slate-800">
                        <div className={`text-sm font-black tabular-nums text-slate-800 dark:text-slate-100 ${color}`}>{value}</div>
                        <div className="text-[9.5px] font-semibold uppercase tracking-wide text-slate-500">{label}</div>
                      </div>
                    ))}
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[11px]">
                    <span className="text-slate-500">Última salida</span>
                    <span className={`font-semibold ${sinceColor(row.days_since_last_out)}`}>{sinceLabel(row.days_since_last_out)}</span>
                  </div>
                </button>
                {isOpen && (
                  <div className="mt-3">
                    <RowDetail row={row} />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[1080px] border-collapse text-left">
            <thead>
              <tr className="bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-500 dark:bg-slate-800">
                <th className="px-3 py-2">Persona</th>
                <th className="px-3 py-2">Estado</th>
                <th className="px-3 py-2 text-right">OT cerradas</th>
                <th className="px-3 py-2 text-right">Con salida</th>
                <th className="px-3 py-2 text-right">Sin salida</th>
                <th className="px-3 py-2">Cobertura vs. equipo</th>
                <th className="px-3 py-2 text-right">Salidas</th>
                <th className="px-3 py-2 text-right">Valor</th>
                <th className="px-3 py-2 text-right">Última salida</th>
              </tr>
            </thead>
            <tbody>
              {loading && !report && (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-sm text-slate-500">
                    <Loader2 className="mx-auto mb-2 animate-spin text-emerald-600" size={20} /> Calculando…
                  </td>
                </tr>
              )}
              {report && visibleRows.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-sm text-slate-500">
                    {rows.length === 0
                      ? 'No hay técnicos ni gestionadores activos.'
                      : 'Nadie coincide con el filtro o la búsqueda.'}
                  </td>
                </tr>
              )}
              {visibleRows.map((row) => {
                const isOpen = expanded === row.user_id;
                const cell = 'border-t border-slate-100 px-3 py-2.5 dark:border-slate-800';
                return (
                  <Fragment key={row.user_id}>
                    <tr
                      className={`cursor-pointer transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40 ${
                        isOpen ? 'bg-slate-50/80 dark:bg-slate-800/40' : ''
                      }`}
                      onClick={() => setExpanded(isOpen ? null : row.user_id)}
                    >
                      <td className={cell}>
                        <div className="flex items-center gap-2">
                          {isOpen ? (
                            <ChevronDown size={14} className="shrink-0 text-slate-400" />
                          ) : (
                            <ChevronRight size={14} className="shrink-0 text-slate-400" />
                          )}
                          <span>
                            <span className="block text-sm font-bold text-slate-800 dark:text-slate-100">{row.name}</span>
                            <span className="block text-[10.5px] text-slate-500 dark:text-slate-400">
                              {roleLabel(row.role)}
                              {row.has_schedule
                                ? ` · ${row.days_worked} día(s) trabajados${row.days_absent ? ` · ${row.days_absent} ausente` : ''}`
                                : ' · sin horario'}
                            </span>
                          </span>
                        </div>
                      </td>
                      <td className={cell} title={row.status_reason}>
                        <StatusPill status={row.status} />
                        {row.small_sample && <span className="mt-0.5 block text-[10px] text-slate-400">pocas OT para concluir</span>}
                      </td>
                      <td className={`${cell} text-right text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200`}>
                        {row.orders_closed}
                      </td>
                      <td className={`${cell} text-right text-xs tabular-nums text-slate-600 dark:text-slate-300`}>{row.orders_with_outs}</td>
                      <td
                        className={`${cell} text-right text-xs font-bold tabular-nums ${
                          row.orders_without_outs > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400'
                        }`}
                      >
                        {row.orders_without_outs}
                      </td>
                      <td className={cell}>
                        <CoverageBar row={row} teamPct={report?.summary.team_coverage_pct ?? null} />
                      </td>
                      <td className={`${cell} text-right text-xs tabular-nums text-slate-700 dark:text-slate-200`}>
                        <span className="font-semibold">{row.outs}</span>
                        {row.outs_without_order > 0 && (
                          <span className="block text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                            {row.outs_without_order} sin OT
                          </span>
                        )}
                      </td>
                      <td className={`${cell} text-right text-xs tabular-nums text-slate-600 dark:text-slate-300`}>
                        {formatCurrency(row.outs_value)}
                      </td>
                      <td className={`${cell} text-right text-xs font-semibold ${sinceColor(row.days_since_last_out)}`}>
                        {sinceLabel(row.days_since_last_out)}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr>
                        <td colSpan={9} className="border-t border-slate-100 bg-slate-50/60 px-4 py-3 dark:border-slate-800 dark:bg-slate-950/40">
                          {/* w-0 + min-w-full: el detalle no ensancha las columnas de la tabla. */}
                          <div className="w-0 min-w-full">
                            <RowDetail row={row} />
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Movimientos de usuarios fuera del equipo evaluado */}
      {outsiders.length > 0 && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <div className="border-b border-slate-100 px-4 py-3 dark:border-slate-800">
            <h2 className="text-sm font-black text-slate-800 dark:text-slate-100">Movimientos fuera del equipo</h2>
            <p className="text-[11.5px] text-slate-500 dark:text-slate-400">
              Movimientos del periodo registrados por usuarios que no se evalúan arriba (administradores, inactivos o creados por la importación).
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left">
              <thead>
                <tr className="bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-500 dark:bg-slate-800">
                  <th className="px-3 py-2">Usuario</th>
                  <th className="px-3 py-2">Situación</th>
                  <th className="px-3 py-2 text-right">Salidas</th>
                  <th className="px-3 py-2 text-right">Entradas</th>
                  <th className="px-3 py-2 text-right">Importadas</th>
                </tr>
              </thead>
              <tbody>
                {outsiders.map((item) => (
                  <tr key={item.user_id}>
                    <td className="border-t border-slate-100 px-3 py-2 dark:border-slate-800">
                      <span className="block text-sm font-bold text-slate-800 dark:text-slate-100">{item.name}</span>
                      <span className="block text-[11px] text-slate-500">{item.email}</span>
                    </td>
                    <td className="border-t border-slate-100 px-3 py-2 text-[12px] dark:border-slate-800">
                      {item.likely_auto_created ? (
                        <span className="font-bold text-amber-700 dark:text-amber-300">Creado por la importación (revisar correo)</span>
                      ) : !item.is_active ? (
                        <span className="text-slate-600 dark:text-slate-300">Usuario inactivo</span>
                      ) : (
                        <span className="text-slate-600 dark:text-slate-300">
                          {item.role === 'ADMINISTRADOR' ? 'Administrador' : item.role === 'OBSERVADOR' ? 'Observador' : roleLabel(item.role)}
                        </span>
                      )}
                    </td>
                    <td className="border-t border-slate-100 px-3 py-2 text-right text-xs tabular-nums dark:border-slate-800">{item.outs}</td>
                    <td className="border-t border-slate-100 px-3 py-2 text-right text-xs tabular-nums dark:border-slate-800">{item.ins}</td>
                    <td className="border-t border-slate-100 px-3 py-2 text-right text-xs tabular-nums dark:border-slate-800">{item.imported}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {report && (
        <p className="px-1 text-[11px] text-slate-400">
          Calculado {formatDateTime(report.generated_at)}. Haz clic en una persona para ver sus OT sin salida y sus últimas salidas.
        </p>
      )}
    </div>
  );
}
