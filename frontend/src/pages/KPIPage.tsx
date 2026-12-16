import { Fragment, useEffect, useState } from 'react';
import { DetailSkeleton } from '../components/common/Skeleton';
import type { ReactNode } from 'react';
import { useLocation, useNavigate, Link } from 'react-router-dom';
import {
  getKPIs,
  updateKPIGoals,
  getChartData,
  getCostsByAsset,
  getTopFailingAssets,
  getAssetFailureOrders,
  getTechnicianPerformance,
  getMttrMtbfByLine,
  getLineAssetsMttrMtbf,
  getResponseTimeZones,
  updateResponseTimeZones,
} from '../api/kpis';
import type {
  KPIResponse,
  KPIMetric,
  ChartData,
  AssetCostData,
  TopFailingAsset,
  FailureOrder,
  TechnicianPerformance,
  LineMttrMtbfResponse,
  LineAssetsMttrMtbfResponse,
} from '../api/kpis';
import { useAuth } from '../context/AuthContext';
import { useSocketRefresh } from '../hooks/useSocketRefresh';
import {
  Target,
  TrendingUp,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Database,
  Settings,
  Download,
  X,
  RefreshCw,
  Users,
  Wrench,
  Activity,
  Package,
  PauseCircle,
  Timer,
  CalendarCheck,
  CalendarClock,
  Filter,
  ChevronDown,
  ChevronRight,
  MapPin,
  GripVertical,
  RotateCcw,
} from 'lucide-react';
import {
  Line,
  BarChart,
  ComposedChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import { formatDate, formatDateTime } from '../utils/dateUtils';
import { formatWorkOrderFolio } from '../utils/folio';
import { downloadWorkbook, excelDateStamp } from '../utils/excelExport';
import { formatCurrency, formatCurrencyAxis } from '../utils/currency';
import { PeriodRangeFilter } from '../components/common/PeriodRangeFilter';
import { firstDayOfMonthYmd, todayYmd } from '../utils/dateRange';
import { FilterScopeFrame } from '../components/common/FilterScopeFrame';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { getZones } from '../api/zones';
import { notify } from '../utils/feedback';
import type { Zone } from '../api/zones';
import { Skeleton } from '../components/common/Skeleton';
import { useBranding } from '../context/BrandingContext';
import { appLocale } from '../i18n/locale';

type MetricStatus = 'good' | 'warn' | 'bad' | 'neutral';

const PERIOD_OPTIONS = [
  { value: 'THIS_WEEK', label: 'Esta semana' },
  { value: 'LAST_WEEK', label: 'Semana pasada' },
  { value: 'THIS_MONTH', label: 'Este mes' },
  { value: 'LAST_MONTH', label: 'Mes pasado' },
  { value: 'THIS_YEAR', label: 'Este año' },
  { value: 'LAST_12_MONTHS', label: 'Últimos 12 meses' },
  { value: 'CUSTOM', label: 'Periodo personalizado…' },
  { value: 'ALL', label: 'Histórico' },
];

const REWORK_DAY_PRESETS = [2, 3, 7, 14];
const DEFAULT_REWORK_DAYS = 2;

/** Bloques reordenables dentro del marco azul de KPIs (orden predeterminado). */
type KpiBlockKey = 'salud' | 'ejecucion' | 'graficas' | 'por_linea' | 'top_fallas' | 'tecnicos' | 'retrabajo';
const KPI_BLOCK_ORDER: KpiBlockKey[] = ['salud', 'ejecucion', 'graficas', 'por_linea', 'top_fallas', 'tecnicos', 'retrabajo'];

const GOAL_LABELS: Record<string, { label: string; unit: string; hint: string }> = {
  COMPLETED_MONTHLY: { label: 'OT finalizadas', unit: '%', hint: 'Porcentaje de órdenes generadas en el periodo que se finalizaron' },
  MTBF: { label: 'MTBF', unit: 'horas', hint: 'Tiempo medio estimado entre fallas (mayor es mejor). 0 = sin meta.' },
  MTTR: { label: 'MTTR', unit: 'horas', hint: 'Tiempo medio de reparación correctiva' },
  RESPONSE_TIME: { label: 'Tiempo de respuesta', unit: 'horas', hint: 'Desde creación hasta inicio de trabajo' },
  SLA: { label: 'Cumplimiento MTTR', unit: '%', hint: '% de correctivas bajo la meta de MTTR' },
  BACKLOG: { label: 'Backlog', unit: 'órdenes', hint: 'Backlog al cierre del periodo: no finalizadas ni anuladas a esa fecha' },
  ASSET_AVAILABILITY: { label: 'Disponibilidad', unit: '%', hint: 'MTBF ÷ (MTBF + MTTR) × 100' },
  REINCIDENCIA: { label: 'Retrabajo', unit: '%', hint: 'Correctivas con falla previa dentro de la ventana definida' },
};

const getStatus = (metric: KPIMetric, moreIsBetter: boolean): MetricStatus => {
  if (metric.isNull || metric.sampleSize === 0) return 'neutral';
  const { value, goal } = metric;
  const target = goal.targetValue;
  if (moreIsBetter) {
    if (value >= target) return 'good';
    if (value >= target * 0.85) return 'warn';
    return 'bad';
  }
  if (value <= target) return 'good';
  if (value <= target * 1.15) return 'warn';
  return 'bad';
};

const statusStyles: Record<MetricStatus, { card: string; value: string; chip: string; bar: string; label: string }> = {
  good: {
    card: 'border-emerald-200 bg-white dark:border-emerald-900/50 dark:bg-slate-900',
    value: 'text-emerald-700 dark:text-emerald-400',
    chip: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/50',
    bar: 'bg-emerald-500',
    label: 'En meta',
  },
  warn: {
    card: 'border-amber-200 bg-white dark:border-amber-900/50 dark:bg-slate-900',
    value: 'text-amber-700 dark:text-amber-400',
    chip: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/50',
    bar: 'bg-amber-500',
    label: 'Cerca de meta',
  },
  bad: {
    card: 'border-rose-200 bg-white dark:border-rose-900/50 dark:bg-slate-900',
    value: 'text-rose-700 dark:text-rose-400',
    chip: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900/50',
    bar: 'bg-rose-500',
    label: 'Fuera de meta',
  },
  neutral: {
    card: 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900',
    value: 'text-slate-700 dark:text-slate-300',
    chip: 'bg-slate-50 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
    bar: 'bg-slate-400',
    label: 'Sin muestra',
  },
};

const panelClass = 'rounded-2xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900 p-5 shadow-sm';

const formatHours = (hours: number): string => {
  if (!Number.isFinite(hours) || hours <= 0) return '0 h';
  return `${hours.toLocaleString(appLocale(), { maximumFractionDigits: 1 })} h`;
};

/** Versión corta para tablas densas (ej. 1,5h). */
const formatHoursCompact = (hours: number): string => {
  if (!Number.isFinite(hours) || hours <= 0) return '0h';
  return `${hours.toLocaleString(appLocale(), { maximumFractionDigits: 1 })}h`;
};

const progressPct = (metric: KPIMetric, moreIsBetter: boolean) => {
  if (!metric.goal.targetValue) return 0;
  if (moreIsBetter) return Math.min(100, (metric.value / metric.goal.targetValue) * 100);
  if (metric.value <= 0) return 100;
  return Math.min(100, (metric.goal.targetValue / Math.max(metric.value, 0.0001)) * 100);
};

export const KPIPage = () => {
  const { companyName, logoSrc } = useBranding();
  const location = useLocation();
  const navigate = useNavigate();
  const { hasPermission, user } = useAuth();
  const [data, setData] = useState<KPIResponse | null>(null);
  const [compareData, setCompareData] = useState<KPIResponse | null>(null);
  const [charts, setCharts] = useState<ChartData[]>([]);
  const [assetCosts, setAssetCosts] = useState<AssetCostData[]>([]);
  const [topFailingAssets, setTopFailingAssets] = useState<TopFailingAsset[]>([]);
  const [techPerformance, setTechPerformance] = useState<TechnicianPerformance[]>([]);
  const [lineMttrMtbf, setLineMttrMtbf] = useState<LineMttrMtbfResponse | null>(null);
  const [expandedLine, setExpandedLine] = useState<string | null>(null);
  const [lineAssets, setLineAssets] = useState<LineAssetsMttrMtbfResponse | null>(null);
  const [isLoadingLineAssets, setIsLoadingLineAssets] = useState(false);
  const [failureOrdersParosOnly, setFailureOrdersParosOnly] = useState(false);
  const [zonesConfigOpen, setZonesConfigOpen] = useState(false);
  const [zonesList, setZonesList] = useState<Zone[]>([]);
  const [respZoneSel, setRespZoneSel] = useState<string[]>([]);
  /** Zona individual para mirar ('' = todas las marcadas). */
  const [zoneFocus, setZoneFocus] = useState<string>('');
  const [isSavingZones, setIsSavingZones] = useState(false);
  // Orden de bloques por usuario (localStorage); null = predeterminado.
  const kpiBlocksKey = `manvik_kpi_blocks_v1_${user?.userId ?? user?.id ?? 'anon'}`;
  const [blockOrder, setBlockOrder] = useState<KpiBlockKey[] | null>(null);
  const [dragEnabled, setDragEnabled] = useState(false);
  const [dragKey, setDragKey] = useState<KpiBlockKey | null>(null);
  const [dragOverKey, setDragOverKey] = useState<KpiBlockKey | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [period, setPeriod] = useState('THIS_MONTH');
  const [customStartDate, setCustomStartDate] = useState(firstDayOfMonthYmd);
  const [customEndDate, setCustomEndDate] = useState(todayYmd);
  const [reworkDays, setReworkDays] = useState(DEFAULT_REWORK_DAYS);
  const [reworkDaysInput, setReworkDaysInput] = useState(String(DEFAULT_REWORK_DAYS));
  const [loadError, setLoadError] = useState(false);

  const [selectedFailureAsset, setSelectedFailureAsset] = useState<{ id: string; name: string } | null>(null);
  const [failureOrders, setFailureOrders] = useState<FailureOrder[]>([]);
  const [isFetchingOrders, setIsFetchingOrders] = useState(false);
  const [goalsForm, setGoalsForm] = useState<Record<string, number>>({});
  // Si la zona enfocada deja de estar marcada, vuelve a «todas las marcadas».
  useEffect(() => {
    if (zoneFocus && !respZoneSel.includes(zoneFocus)) setZoneFocus('');
  }, [respZoneSel, zoneFocus]);

  /** Zonas efectivas: si hay una enfocada se mide solo esa; si no, todas las marcadas. */
  const effectiveZoneIds = zoneFocus ? [zoneFocus] : respZoneSel;

  const periodQuery = {
    period,
    startDate: period === 'CUSTOM' ? customStartDate : undefined,
    endDate: period === 'CUSTOM' ? customEndDate : undefined,
    reworkDays,
    zoneIds: effectiveZoneIds,
  };

  const fetchData = async (background = false) => {
    if (period === 'CUSTOM' && (!customStartDate || !customEndDate)) {
      if (!background) setIsLoading(false);
      return;
    }
    try {
      if (!background) {
        setIsLoading(true);
        setLoadError(false);
      }
      const [kpiData, chartData, costData, topFailingData, techData, lineData] = await Promise.all([
        getKPIs(periodQuery),
        getChartData(periodQuery).catch(() => []),
        getCostsByAsset(periodQuery).catch(() => []),
        getTopFailingAssets(periodQuery).catch(() => []),
        getTechnicianPerformance(periodQuery).catch(() => []),
        getMttrMtbfByLine(periodQuery).catch(() => null),
      ]);
      setData(kpiData);

      if (period === 'THIS_WEEK') {
        try {
          setCompareData(await getKPIs({ period: 'LAST_WEEK', reworkDays }));
        } catch {
          setCompareData(null);
        }
      } else {
        setCompareData(null);
      }

      if (kpiData.reworkWindowDays) {
        setReworkDays(kpiData.reworkWindowDays);
        setReworkDaysInput(String(kpiData.reworkWindowDays));
      }
      setCharts(chartData);
      setAssetCosts(costData);
      setTopFailingAssets(topFailingData);
      setTechPerformance(techData);
      setLineMttrMtbf(lineData);

      const formState: Record<string, number> = {};
      Object.entries(kpiData.metrics).forEach(([key, metric]) => {
        formState[key] = metric.goal.targetValue;
      });
      setGoalsForm(formState);
    } catch (error) {
      console.error('Error fetching KPI data:', error);
      if (!background) {
        setLoadError(true);
        setData(null);
        setCompareData(null);
      }
    } finally {
      if (!background) setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [period, reworkDays, customStartDate, customEndDate, respZoneSel, zoneFocus]);

  // Carga zonas y la selección guardada al entrar, para que el desplegable
  // de «Zonas de respuesta» esté disponible sin abrir antes la ventana.
  useEffect(() => {
    let cancelled = false;
    void Promise.all([getZones(), getResponseTimeZones().catch(() => ({ zoneIds: null }))])
      .then(([zonesData, configData]) => {
        if (cancelled) return;
        setZonesList(zonesData);
        setRespZoneSel((current) => (
          current.length > 0 ? current : (configData.zoneIds ?? zonesData.map((zone) => zone.id))
        ));
      })
      .catch(() => { /* se mantiene lo que haya */ });
    return () => { cancelled = true; };
  }, []);

  useSocketRefresh(['refresh_work_orders', 'refresh_inventory'], () => { void fetchData(true); });

  const applyReworkDays = (value: number) => {
    const clamped = Math.min(90, Math.max(1, Math.round(value) || DEFAULT_REWORK_DAYS));
    setReworkDays(clamped);
    setReworkDaysInput(String(clamped));
  };

  useEffect(() => {
    if (!selectedFailureAsset) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedFailureAsset(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedFailureAsset]);

  const handleSaveGoals = async () => {
    try {
      setIsLoading(true);
      const updated = Object.entries(goalsForm).map(([key, value]) => ({
        metricKey: key,
        targetValue: value,
        unit: GOAL_LABELS[key]?.unit || 'auto',
      }));
      await updateKPIGoals(updated);
      setIsEditing(false);
      await fetchData();
    } catch (error) {
      console.error(error);
      notify('Error al guardar las metas');
      setIsLoading(false);
    }
  };

  const handleAssetClick = async (assetId: string, assetName: string, machineStoppedOnly = false) => {
    setSelectedFailureAsset({ id: assetId, name: assetName });
    setFailureOrdersParosOnly(machineStoppedOnly);
    setIsFetchingOrders(true);
    try {
      setFailureOrders(await getAssetFailureOrders(assetId, periodQuery, machineStoppedOnly));
    } catch (error) {
      console.error(error);
      notify('Error al obtener el detalle de fallas');
    } finally {
      setIsFetchingOrders(false);
    }
  };

  const handleLineExpand = async (line: string) => {
    if (expandedLine === line) {
      setExpandedLine(null);
      setLineAssets(null);
      return;
    }
    setExpandedLine(line);
    setLineAssets(null);
    setIsLoadingLineAssets(true);
    try {
      setLineAssets(await getLineAssetsMttrMtbf(line, periodQuery));
    } catch (error) {
      console.error(error);
      setLineAssets(null);
    } finally {
      setIsLoadingLineAssets(false);
    }
  };

  const openZonesConfig = async () => {
    setZonesConfigOpen(true);
    try {
      const [zonesData, configData] = await Promise.all([
        getZones(),
        getResponseTimeZones().catch(() => ({ zoneIds: null })),
      ]);
      setZonesList(zonesData);
      setRespZoneSel(configData.zoneIds ?? zonesData.map((z) => z.id));
    } catch (error) {
      console.error(error);
    }
  };

  const saveZonesConfig = async () => {
    setIsSavingZones(true);
    try {
      await updateResponseTimeZones(respZoneSel);
      setZonesConfigOpen(false);
      await fetchData();
    } catch (error) {
      console.error(error);
      notify('Error al guardar las zonas del tiempo de respuesta');
    } finally {
      setIsSavingZones(false);
    }
  };

  const toggleZoneSel = (id: string) => {
    setRespZoneSel((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  // Cargar orden de bloques del usuario.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(kpiBlocksKey);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      const known = parsed.filter((k): k is KpiBlockKey =>
        (KPI_BLOCK_ORDER as readonly string[]).includes(String(k)),
      );
      if (known.length === KPI_BLOCK_ORDER.length) setBlockOrder(known);
    } catch {
      /* configuración corrupta → se ignora */
    }
  }, [kpiBlocksKey]);

  const effectiveBlockOrder = blockOrder ?? KPI_BLOCK_ORDER;

  const persistBlockOrder = (next: KpiBlockKey[] | null) => {
    setBlockOrder(next);
    try {
      if (next === null) localStorage.removeItem(kpiBlocksKey);
      else localStorage.setItem(kpiBlocksKey, JSON.stringify(next));
    } catch {
      /* quota / modo privado */
    }
  };

  const handleBlockDragStart = (key: KpiBlockKey) => setDragKey(key);
  const handleBlockDragOver = (e: React.DragEvent, key: KpiBlockKey) => {
    e.preventDefault();
    if (dragOverKey !== key) setDragOverKey(key);
  };
  const handleBlockDrop = (key: KpiBlockKey) => {
    const from = dragKey;
    setDragKey(null);
    setDragOverKey(null);
    setDragEnabled(false);
    if (!from || from === key) return;
    const next = [...effectiveBlockOrder];
    const fromIdx = next.indexOf(from);
    const toIdx = next.indexOf(key);
    if (fromIdx < 0 || toIdx < 0) return;
    next.splice(fromIdx, 1);
    next.splice(toIdx, 0, from);
    persistBlockOrder(next);
  };
  const handleBlockDragEnd = () => {
    setDragKey(null);
    setDragOverKey(null);
    setDragEnabled(false);
  };

  const blockProps = (key: KpiBlockKey) => ({
    draggable: dragEnabled,
    onDragStart: () => handleBlockDragStart(key),
    onDragOver: (e: React.DragEvent) => handleBlockDragOver(e, key),
    onDragLeave: () => setDragOverKey((k) => (k === key ? null : k)),
    onDrop: () => handleBlockDrop(key),
    onDragEnd: handleBlockDragEnd,
    style: { order: effectiveBlockOrder.indexOf(key) },
  });

  const blockClass = (key: KpiBlockKey) =>
    `relative group/block transition-opacity ${dragKey === key ? 'opacity-40' : ''} ${
      dragOverKey === key && dragKey !== key
        ? 'outline outline-2 outline-dashed outline-offset-4 outline-emerald-400 dark:outline-emerald-500 rounded-lg'
        : ''
    }`;

  const dragHandle = (
    <button
      type="button"
      onMouseDown={(e) => {
        e.stopPropagation();
        setDragEnabled(true);
      }}
      onMouseUp={() => setDragEnabled(false)}
      className="absolute -left-1 top-4 z-10 hidden sm:flex items-center justify-center w-6 h-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 shadow-sm cursor-grab active:cursor-grabbing opacity-0 group-hover/block:opacity-100 transition-opacity print:hidden"
      title="Arrastra para mover este bloque"
      aria-label="Mover bloque"
    >
      <GripVertical size={15} />
    </button>
  );

  const formatPeriodLabel = () => {
    if (!data?.period) return PERIOD_OPTIONS.find((p) => p.value === period)?.label || period;
    const start = new Date(data.period.start).toLocaleDateString(appLocale(), { day: 'numeric', month: 'short' });
    const end = new Date(data.period.end).toLocaleDateString(appLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
    return `${start} — ${end}`;
  };

  const handleExportExcel = () => {
    if (!data) {
      notify('No hay datos de KPIs para exportar. Espera a que cargue el periodo.');
      return;
    }
    const periodLabel = formatPeriodLabel();
    const resumenRows = Object.entries(data.metrics).map(([key, metric]) => {
      const meta = GOAL_LABELS[key];
      return {
        Indicador: meta?.label || key,
        Valor: metric.isNull ? '' : metric.value,
        Meta: metric.goal.targetValue,
        Unidad: meta?.unit || metric.goal.unit || '',
        Muestra: metric.sampleSize ?? '',
        Periodo: periodLabel,
        'OT relevantes': data.totalOrders,
      };
    });
    const ordenesRows = topFailingAssets.map((a) => ({
      Equipo: a.assetName,
      Fallas: a.count,
      Periodo: periodLabel,
    }));
    const costosRows = assetCosts.map((a) => ({
      Equipo: a.assetName,
      'Costo total': a.totalCost,
      Periodo: periodLabel,
    }));
    const tecnicosRows = techPerformance.map((t) => ({
      Técnico: t.name,
      Finalizadas: t.Finalizadas,
      'Horas labor periodo': t.HorasLaborPeriodo ?? 0,
      'Tiempo promedio (h)': t.TiempoPromedioHoras ?? 0,
      'En proceso': t.EnProceso,
      Pendientes: t.Pendientes,
      Pausadas: t.Pausadas,
      Total: t.Total,
      'Carga hoy': t.CargaHoy,
      'Tiempo espera (h)': t.TiempoEsperaHoras,
      'Finalizadas semana': t.FinalizadasSemana,
      'Horas labor semana': t.HorasLaborSemana,
    }));
    const chartsRows = charts.map((c) => ({
      Mes: c.month,
      Costos: c.costos,
      MTTR: c.mttr,
      MTBF: c.mtbf,
      'Muestra MTBF': c.mtbfSample ?? '',
    }));
    const lineasRows = (lineMttrMtbf?.lines ?? []).map((l) => ({
      Línea: l.line,
      'Paros (fallas)': l.failures,
      'Correctivas levantadas (MTBF)': l.mtbfSample ?? '',
      'MTTR (h)': l.mttrHours ?? '',
      'MTBF (h)': l.mtbfHours ?? '',
      'Horas operativas': l.operationalHours,
      Días: lineMttrMtbf?.days ?? '',
      'Horas/día': lineMttrMtbf?.hoursPerDay ?? '',
      Periodo: periodLabel,
    }));
    const equiposLineaRows = lineAssets
      ? lineAssets.assets.map((a) => ({
          Línea: lineAssets.line,
          Equipo: a.name,
          Código: a.internalCode,
          Estado: a.status,
          'Paros (fallas)': a.failures,
          'Correctivas levantadas (MTBF)': a.mtbfSample ?? '',
          'MTTR (h)': a.mttrHours ?? '',
          'MTBF (h)': a.mtbfHours ?? '',
          'Horas operativas': a.operationalHours,
          Periodo: periodLabel,
        }))
      : [];

    downloadWorkbook(`kpis_${excelDateStamp()}.xlsx`, [
      { name: 'Resumen', rows: resumenRows },
      { name: 'MTTR-MTBF por linea', rows: lineasRows },
      ...(equiposLineaRows.length
        ? [{ name: `Equipos ${lineAssets?.line ?? ''}`.trim(), rows: equiposLineaRows }]
        : []),
      { name: 'Top fallas', rows: ordenesRows },
      { name: 'Costos por equipo', rows: costosRows },
      { name: 'Tecnicos', rows: tecnicosRows },
      { name: 'Tendencia', rows: chartsRows },
    ]);
  };

  const techDashSummary = {
    cargaHoy: techPerformance.reduce((s, r) => s + (r.CargaHoy ?? 0), 0),
    pausadas: techPerformance.reduce((s, r) => s + (r.Pausadas ?? 0), 0),
    tiempoEspera: techPerformance.reduce((s, r) => s + (r.TiempoEsperaHoras ?? 0), 0),
    finalizadasSemana: techPerformance.reduce((s, r) => s + (r.FinalizadasSemana ?? 0), 0),
    horasLaborSemana: techPerformance.reduce((s, r) => s + (r.HorasLaborSemana ?? 0), 0),
  };

  const techWeeklyChart = [...techPerformance]
    .filter((r) => (r.FinalizadasSemana ?? 0) > 0 || (r.HorasLaborSemana ?? 0) > 0)
    .sort((a, b) => (b.FinalizadasSemana ?? 0) - (a.FinalizadasSemana ?? 0))
    .slice(0, 8)
    .map((r) => ({
      name: r.name.split(' ')[0] || r.name,
      fullName: r.name,
      finalizadas: r.FinalizadasSemana ?? 0,
      horas: r.HorasLaborSemana ?? 0,
    }));

  const techPeriodCompletedChart = [...techPerformance]
    .filter((r) => (r.Finalizadas ?? 0) > 0)
    .sort((a, b) => (b.Finalizadas ?? 0) - (a.Finalizadas ?? 0))
    .slice(0, 12)
    .map((r) => ({
      name: r.name.length > 18 ? `${r.name.slice(0, 18)}…` : r.name,
      fullName: r.name,
      finalizadas: r.Finalizadas ?? 0,
    }));

  const techPeriodAvgTimeChart = [...techPerformance]
    .filter((r) => (r.Finalizadas ?? 0) > 0 && (r.TiempoPromedioHoras ?? 0) > 0)
    .sort((a, b) => (a.TiempoPromedioHoras ?? 0) - (b.TiempoPromedioHoras ?? 0))
    .slice(0, 12)
    .map((r) => ({
      name: r.name.length > 18 ? `${r.name.slice(0, 18)}…` : r.name,
      fullName: r.name,
      promedio: r.TiempoPromedioHoras ?? 0,
      finalizadas: r.Finalizadas ?? 0,
    }));

  const renderKpiCard = (
    title: string,
    icon: ReactNode,
    metric: KPIMetric,
    moreIsBetter: boolean,
    formatter: (val: number) => string,
    unit: string,
    tooltip: string,
    onClick?: () => void,
    hero = false,
  ) => {
    const hasGoal = metric.goalConfigured !== false;
    const status = hasGoal ? getStatus(metric, moreIsBetter) : 'neutral';
    const styles = statusStyles[status];
    const pct = progressPct(metric, moreIsBetter);

    return (
      <button
        type="button"
        title={tooltip}
        onClick={onClick}
        className={`min-w-0 text-left rounded-2xl border p-3 sm:p-5 shadow-sm transition hover:border-slate-300 dark:hover:border-slate-600 ${styles.card} ${hero ? 'sm:min-h-[150px]' : ''} ${onClick ? 'cursor-pointer' : 'cursor-default'}`}
      >
        <div className="flex items-start justify-between gap-3 mb-2 sm:mb-3">
          <div className="min-w-0">
            <p className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">{title}</p>
            <div className={`mt-1 flex items-baseline gap-1.5 ${styles.value}`}>
              <span className={`font-black ${hero ? 'text-2xl sm:text-4xl' : 'text-2xl sm:text-3xl'}`}>
                {metric.isNull || (metric.sampleSize === 0 && metric.value === 0 && title !== 'Backlog' && title !== 'OT finalizadas')
                  ? '—'
                  : formatter(metric.value)}
              </span>
              <span className="text-xs font-semibold text-slate-400 dark:text-slate-500">{unit}</span>
            </div>
          </div>
          <div className="hidden sm:block rounded-xl bg-slate-100 dark:bg-slate-800 p-2 text-slate-600 dark:text-slate-400">{icon}</div>
        </div>

        {hasGoal && <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
          <div className={`h-full rounded-full transition-all ${styles.bar}`} style={{ width: `${pct}%` }} />
        </div>}

        <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 text-[11px] sm:text-xs">
          <span className="font-medium text-slate-500 dark:text-slate-400">
            {hasGoal ? `Meta: ${formatter(metric.goal.targetValue)} ${unit}` : 'Meta sin configurar'}
          </span>
          <span className={`rounded-full border px-2 py-0.5 font-bold ${styles.chip}`}>{!hasGoal && !metric.isNull ? 'Sin meta' : styles.label}</span>
        </div>
        {title === 'MTBF' && <p className="mt-1.5 sm:mt-2 text-[11px] text-slate-500">Estimado · mayor es mejor</p>}
        {typeof metric.sampleSize === 'number' && (
          <p className="mt-1.5 sm:mt-2 text-[10px] sm:text-[11px] text-slate-400">{metric.sampleSize} muestra{metric.sampleSize === 1 ? '' : 's'}{metric.missingCount ? ` · ${metric.missingCount} sin tiempo válido (excluidas)` : ''}</p>
        )}
      </button>
    );
  };

  if (isLoading && !data) {
    return <div className="p-8"><DetailSkeleton /></div>;
  }

  return (
    <div className="space-y-6">
      <div className="hidden print:flex justify-between items-end border-b-2 border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          {logoSrc && <img src={logoSrc} alt="" className="h-12 max-w-[10rem] object-contain" />}
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">Reporte de Indicadores</h1>
            <p className="text-slate-500 mt-1">{companyName ? `${companyName} · ` : ''}Mantenimiento · Manvik</p>
          </div>
        </div>
        <div className="text-right text-sm text-slate-600">
          <p className="font-bold">Generado:</p>
          <p>{formatDateTime(new Date())}</p>
        </div>
      </div>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between print:hidden">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-800 dark:text-slate-100 tracking-tight">Indicadores de mantenimiento</h1>
          <p className="text-slate-500 dark:text-slate-400 mt-1 text-sm">
            Periodo activo: <span className="font-semibold text-slate-700 dark:text-slate-300">{formatPeriodLabel()}</span>
            {data ? ` · ${data.totalOrders} registros relevantes` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/stats/team"
            className="flex items-center gap-2 px-3 py-2.5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-sm font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-900/40"
            title="Abrir el tablero de desempeño por técnico"
          >
            <Users size={16} />
            Desempeño del equipo
          </Link>
          <button
            type="button"
            onClick={handleExportExcel}
            className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700"
            title="Exportar periodo a Excel (.xlsx)"
          >
            <Download size={16} />
            Excel
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-2 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            title="Imprimir / PDF"
          >
            <Download size={16} />
            Imprimir
          </button>
          {hasPermission('MANAGE_KPIS') && (
            <button
              type="button"
              onClick={() => setIsEditing((v) => !v)}
              className="flex items-center gap-2 px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Settings size={16} />
              Metas
            </button>
          )}
        </div>
      </div>

      {isEditing && data && (
        <div className={`${panelClass} print:hidden`}>
          <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100 mb-4">Configurar metas</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {Object.keys(goalsForm).map((key) => (
              <div key={key}>
                <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {GOAL_LABELS[key]?.label || key}
                  <span className="ml-1 font-normal text-slate-400 dark:text-slate-500">({GOAL_LABELS[key]?.unit})</span>
                </label>
                <input
                  type="number"
                  step="0.1"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                  value={goalsForm[key]}
                  onChange={(e) => setGoalsForm({ ...goalsForm, [key]: Number(e.target.value) })}
                />
                <p className="mt-1 text-[11px] text-slate-400">{GOAL_LABELS[key]?.hint}</p>
              </div>
            ))}
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={() => setIsEditing(false)} className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 font-medium hover:bg-slate-50 dark:hover:bg-slate-800">
              Cancelar
            </button>
            <button type="button" onClick={handleSaveGoals} className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold">
              Guardar metas
            </button>
          </div>
        </div>
      )}

      <FilterScopeFrame
        title="Indicadores por periodo"
        icon={CalendarClock}
        tone="blue"
        className="print:border-0 print:bg-transparent print:p-0"
        hint="El periodo y las zonas marcadas en «Zonas de respuesta» aplican a tarjetas, gráficos, costos, fallas, finalizadas por técnico y retrabajo dentro de este marco. La rueda junto a las zonas te deja mirar una sola de las marcadas. Arrastra los bloques por la agarradera lateral (⋮⋮) para reordenarlos; el orden se guarda por usuario."
        toolbar={
          <>
            <Filter size={16} className="text-slate-400 shrink-0" />
            <label className="sr-only" htmlFor="kpi-period">Periodo</label>
            <SearchableSelect
              id="kpi-period"
              value={period}
              onChange={(next) => {
                setPeriod(next);
                if (next === 'CUSTOM') {
                  if (!customStartDate) setCustomStartDate(firstDayOfMonthYmd());
                  if (!customEndDate) setCustomEndDate(todayYmd());
                }
              }}
              options={PERIOD_OPTIONS}
              placeholder="Buscar…"
              inputClassName="px-3 py-2 pr-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-sm font-semibold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            {period === 'CUSTOM' && (
              <PeriodRangeFilter
                startDate={customStartDate}
                endDate={customEndDate}
                onStartChange={setCustomStartDate}
                onEndChange={setCustomEndDate}
                size="sm"
              />
            )}
            {blockOrder !== null && (
              <button
                type="button"
                onClick={() => persistBlockOrder(null)}
                className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                title="Volver al orden predeterminado de los bloques"
              >
                <RotateCcw size={13} /> Orden predeterminado
              </button>
            )}
            {respZoneSel.length > 0 && (
              <div className="inline-flex items-center gap-1.5" title="Ver una sola de las zonas marcadas">
                <MapPin size={15} className="text-slate-400 shrink-0" />
                <SearchableSelect
                  value={zoneFocus}
                  onChange={setZoneFocus}
                  options={[
                    { value: '', label: `Todas las marcadas (${respZoneSel.length})` },
                    ...zonesList
                      .filter((zone) => respZoneSel.includes(zone.id))
                      .map((zone) => ({ value: zone.id, label: zone.name })),
                  ]}
                  placeholder="Todas las marcadas"
                  inputClassName="px-3 py-2 pr-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-sm min-w-44 text-slate-700 dark:text-slate-200"
                />
              </div>
            )}
            {user?.role === 'ADMINISTRADOR' && (
              <button
                type="button"
                onClick={openZonesConfig}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 ml-auto"
                title="Configurar las zonas que mide el Tiempo de respuesta"
              >
                <MapPin size={15} className="text-slate-400" />
                Zonas de respuesta
              </button>
            )}
            <button
              type="button"
              onClick={() => fetchData()}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800"
              title="Actualizar"
            >
              <RefreshCw size={16} className={isLoading ? 'animate-spin' : ''} />
            </button>
          </>
        }
      >

      {period === 'THIS_WEEK' && data && compareData && (
        <div className="rounded-2xl border border-sky-200/80 bg-sky-50/40 p-3 dark:border-sky-900/50 dark:bg-sky-950/20 print:hidden">
          <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-300">
            Esta semana vs semana pasada
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
            {([
              {
                key: 'orders',
                label: 'Órdenes',
                current: data.totalOrders,
                previous: compareData.totalOrders,
                format: (v: number) => String(v),
                invert: false,
              },
              {
                key: 'completed',
                label: 'Finalizadas',
                current: data.metrics.COMPLETED_MONTHLY.value,
                previous: compareData.metrics.COMPLETED_MONTHLY.value,
                format: (v: number) => String(Math.round(v)),
                invert: false,
              },
              {
                key: 'mttr',
                label: 'MTTR',
                current: data.metrics.MTTR.value,
                previous: compareData.metrics.MTTR.value,
                format: (v: number) => formatHours(v),
                invert: true,
              },
              {
                key: 'sla',
                label: 'SLA',
                current: data.metrics.SLA.value,
                previous: compareData.metrics.SLA.value,
                format: (v: number) => `${v.toLocaleString('es-MX', { maximumFractionDigits: 1 })}%`,
                invert: false,
              },
              {
                key: 'backlog',
                label: 'Backlog',
                current: data.metrics.BACKLOG.value,
                previous: compareData.metrics.BACKLOG.value,
                format: (v: number) => String(Math.round(v)),
                invert: true,
              },
            ] as const).map((item) => {
              const delta = item.current - item.previous;
              const better = item.invert ? delta < 0 : delta > 0;
              const worse = item.invert ? delta > 0 : delta < 0;
              const deltaAbs = Math.abs(delta);
              const deltaLabel =
                item.key === 'mttr'
                  ? formatHours(deltaAbs)
                  : item.key === 'sla'
                    ? `${deltaAbs.toLocaleString('es-MX', { maximumFractionDigits: 1 })} pp`
                    : String(Math.round(deltaAbs));
              return (
                <div
                  key={item.key}
                  className="rounded-xl border border-white/80 bg-white px-3 py-2 shadow-sm dark:border-slate-700 dark:bg-slate-900"
                >
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{item.label}</p>
                  <p className="mt-0.5 text-base font-black tabular-nums text-slate-800 dark:text-slate-100">
                    {item.format(item.current)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    ant. {item.format(item.previous)}
                    {delta !== 0 && (
                      <span
                        className={`ml-1.5 font-bold ${
                          better ? 'text-emerald-600' : worse ? 'text-rose-600' : 'text-slate-500'
                        }`}
                      >
                        {delta > 0 ? '↑' : '↓'} {deltaLabel}
                      </span>
                    )}
                    {delta === 0 && <span className="ml-1.5 font-medium text-slate-400">=</span>}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {loadError && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 dark:border-amber-900/50 dark:bg-amber-950/30 p-6 text-center">
          <AlertTriangle className="mx-auto text-amber-500 mb-2" size={28} />
          <p className="font-bold text-slate-800 dark:text-slate-100">No se pudieron cargar los indicadores</p>
          <button type="button" onClick={() => fetchData()} className="mt-3 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold">
            Reintentar
          </button>
        </div>
      )}

      {data && data.totalOrders === 0 && (
        <div className={`${panelClass} py-16 text-center`}>
          <Database size={40} className="mx-auto text-slate-300 dark:text-slate-600 mb-3" />
          <h2 className="text-xl font-bold text-slate-700 dark:text-slate-200">Sin datos en este periodo</h2>
          <p className="text-slate-500 dark:text-slate-400 mt-2 max-w-md mx-auto text-sm">
            Cambia el periodo a <strong>Este año</strong> o <strong>Histórico</strong> para ver indicadores.
          </p>
          {period !== 'ALL' && (
            <button
              type="button"
              onClick={() => setPeriod('ALL')}
              className="mt-4 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold"
            >
              Ver histórico completo
            </button>
          )}
        </div>
      )}

      {data && data.totalOrders > 0 && (
        <div className="flex flex-col gap-6">
          <section {...blockProps('salud')} className={blockClass('salud')}>
            {dragHandle}
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-3">Salud de planta</h2>
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-4">
              {renderKpiCard(
                'Disponibilidad',
                <Activity size={18} />,
                data.metrics.ASSET_AVAILABILITY,
                true,
                (v) => v.toFixed(1),
                '%',
                data.metrics.ASSET_AVAILABILITY.methodology || 'Disponibilidad.',
                undefined,
                true,
              )}
              {renderKpiCard(
                'MTTR',
                <Wrench size={18} />,
                data.metrics.MTTR,
                false,
                (v) => v.toFixed(1),
                'h',
                data.metrics.MTTR.methodology || 'Tiempo medio de reparación.',
                undefined,
                true,
              )}
              {renderKpiCard(
                'MTBF',
                <Clock size={18} />,
                data.metrics.MTBF,
                true,
                (v) => v.toLocaleString('es-MX', { maximumFractionDigits: 1 }),
                'h',
                data.metrics.MTBF.methodology || 'Tiempo medio estimado entre fallas.',
                undefined,
                true,
              )}
              {renderKpiCard(
                'Backlog',
                <AlertTriangle size={18} />,
                data.metrics.BACKLOG,
                false,
                (v) => v.toString(),
                'OT',
                data.metrics.BACKLOG.methodology || 'Backlog al cierre del periodo.',
                () => navigate('/dashboard'),
                true,
              )}
            </div>
          </section>

          <section {...blockProps('ejecucion')} className={blockClass('ejecucion')}>
            {dragHandle}
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-3">Ejecución y calidad</h2>
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-4">
              {renderKpiCard(
                'OT finalizadas',
                <CheckCircle2 size={18} />,
                data.metrics.COMPLETED_MONTHLY,
                true,
                (v) => v.toFixed(1),
                '%',
                data.metrics.COMPLETED_MONTHLY.methodology || 'Porcentaje de finalizadas.',
                () => navigate('/dashboard?status=FINALIZADO'),
              )}
              {renderKpiCard(
                'Tiempo respuesta',
                <Clock size={18} />,
                data.metrics.RESPONSE_TIME,
                false,
                (v) => v.toFixed(1),
                'h',
                data.metrics.RESPONSE_TIME.methodology || 'Promedio de tiempo de respuesta.',
              )}
              {renderKpiCard(
                'Cumpl. MTTR',
                <Target size={18} />,
                data.metrics.SLA,
                true,
                (v) => v.toFixed(1),
                '%',
                data.metrics.SLA.methodology || 'Cumplimiento MTTR.',
              )}
              {renderKpiCard(
                'Retrabajo',
                <RefreshCw size={18} />,
                data.metrics.REINCIDENCIA,
                false,
                (v) => v.toFixed(1),
                '%',
                data.metrics.REINCIDENCIA.methodology || 'Retrabajo.',
              )}
            </div>
          </section>

          <section {...blockProps('graficas')} className={`grid grid-cols-1 xl:grid-cols-2 gap-4 ${blockClass('graficas')}`}>
            {dragHandle}
            <div className={panelClass}>
              <div className="flex items-center gap-2 mb-3">
                <TrendingUp className="text-emerald-600 dark:text-emerald-400" size={20} />
                <div>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100">MTTR y MTBF</h3>
                  <p className="text-xs text-slate-400">Tendencia mensual de tiempos de mantenimiento</p>
                </div>
              </div>
              <div className="mb-3 flex flex-wrap gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 dark:border-slate-700 dark:bg-slate-800">
                  <strong>Horizontal:</strong> mes
                </span>
                <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 dark:border-slate-700 dark:bg-slate-800">
                  <strong>Vertical:</strong> horas (MTTR eje izq., MTBF eje der.)
                </span>
                <span className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
                  <strong>MTTR:</strong> reparación (↓ mejor)
                </span>
                <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
                  <strong>MTBF estimado:</strong> entre fallas (↑ mejor). Usa el número de zonas seleccionadas en «Zonas de respuesta» y {charts[0]?.mtbfAssumptionHoursPerDay ?? 24} h/día ÷ correctivas levantadas (excluye anuladas); no es una medición histórica de horas reales.
                </span>
              </div>
              <div className="h-80">
                {charts.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={charts} margin={{ top: 4, right: 16, left: 8, bottom: 40 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border)" />
                      <Legend verticalAlign="top" height={32} />
                      <XAxis
                        dataKey="month"
                        tick={{ fill: 'var(--color-fg-muted)', fontSize: 12 }}
                        tickMargin={6}
                        axisLine={false}
                        tickLine={false}
                        label={{ value: 'Mes / periodo', position: 'bottom', offset: 18, fill: 'var(--color-fg-muted)', fontSize: 11 }}
                      />
                      <YAxis
                        yAxisId="left"
                        tick={{ fill: 'var(--color-fg-muted)', fontSize: 12 }}
                        width={48}
                        axisLine={false}
                        tickLine={false}
                        label={{ value: 'MTTR (h)', angle: -90, position: 'insideLeft', offset: 0, fill: 'var(--color-fg-muted)', fontSize: 11 }}
                      />
                      <YAxis
                        yAxisId="right"
                        orientation="right"
                        tick={{ fill: 'var(--color-fg-muted)', fontSize: 12 }}
                        width={56}
                        axisLine={false}
                        tickLine={false}
                        label={{ value: 'MTBF (h)', angle: 90, position: 'insideRight', offset: 0, fill: 'var(--color-fg-muted)', fontSize: 11 }}
                      />
                      <Tooltip
                        formatter={(val, name) => [
                          name === 'MTTR (horas)' ? `${Number(val).toFixed(2)} h` : `${Number(val).toFixed(0)} h`,
                          name ?? '',
                        ]}
                        contentStyle={{ borderRadius: 12, border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-fg)', boxShadow: '0 4px 12px rgb(0 0 0 / 0.08)' }}
                      />
                      <Bar yAxisId="left" dataKey="mttr" name="MTTR (horas)" fill="#f59e0b" radius={[4, 4, 0, 0]} barSize={22} />
                      <Line yAxisId="right" dataKey="mtbf" name="MTBF flota (horas)" stroke="#059669" strokeWidth={2.5} dot={{ r: 3 }} />
                    </ComposedChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-slate-400 dark:text-slate-500 text-sm">Sin serie temporal</div>
                )}
              </div>
            </div>

            <div className={panelClass}>
              <div className="flex items-center gap-2 mb-4">
                <Package className="text-emerald-600 dark:text-emerald-400" size={20} />
                <div>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100">Costo de refacciones</h3>
                  <p className="text-xs text-slate-400">Solo consumos de inventario ligados a OT</p>
                </div>
              </div>
              <div className="h-72">
                {charts.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={charts} margin={{ top: 4, right: 8, left: 8, bottom: 40 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border)" />
                      <XAxis
                        dataKey="month"
                        tick={{ fill: 'var(--color-fg-muted)', fontSize: 12 }}
                        tickMargin={6}
                        axisLine={false}
                        tickLine={false}
                        label={{ value: 'Mes / periodo', position: 'bottom', offset: 18, fill: 'var(--color-fg-muted)', fontSize: 11 }}
                      />
                      <YAxis tick={{ fill: 'var(--color-fg-muted)', fontSize: 12 }} axisLine={false} tickLine={false} tickFormatter={(v) => formatCurrencyAxis(v)} />
                      <Tooltip
                        formatter={(val) => [formatCurrency(Number(val)), 'Refacciones']}
                        contentStyle={{ borderRadius: 12, border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-fg)', boxShadow: '0 4px 12px rgb(0 0 0 / 0.08)' }}
                      />
                      <Bar dataKey="costos" fill="#059669" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-slate-400 dark:text-slate-500 text-sm">Sin consumos en el periodo</div>
                )}
              </div>
            </div>
          </section>

          {/* MTTR/MTBF por línea de producción (L1–L5) */}
          <section {...blockProps('por_linea')} className={`${panelClass} ${blockClass('por_linea')}`}>
            {dragHandle}
            <div className="flex items-center gap-2 mb-3">
              <TrendingUp className="text-violet-600 dark:text-violet-400" size={20} />
              <div>
                <h3 className="font-bold text-slate-800 dark:text-slate-100">MTTR y MTBF por línea (L1–L5)</h3>
                <p className="text-xs text-slate-400">
                  Paros correctivos con máquina detenida ·{' '}
                  {lineMttrMtbf
                    ? `${lineMttrMtbf.days} días × ${lineMttrMtbf.hoursPerDay} h/día × 1 zona por línea`
                    : 'Cargando periodo…'}
                </p>
              </div>
            </div>

            <div className="mb-3 flex flex-wrap gap-2 text-[11px] text-slate-600 dark:text-slate-300">
              <span className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
                <strong>MTTR:</strong> promedio de reparación de paros finalizados (↓ mejor)
              </span>
              <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
                <strong>MTBF estimado:</strong> días × 24 h/día × 1 zona ÷ correctivas levantadas (↑ mejor)
              </span>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
              <div className="xl:col-span-2">
                {lineMttrMtbf ? (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-[11px] uppercase tracking-wider text-slate-400 border-b border-slate-200 dark:border-slate-700">
                        <th className="py-2 pr-3 font-medium">Línea</th>
                        <th className="py-2 pr-3 text-right font-medium">Paros</th>
                        <th className="py-2 pr-3 text-right font-medium">Correctivas</th>
                        <th className="py-2 pr-3 text-right font-medium">MTTR (h)</th>
                        <th className="py-2 pr-3 text-right font-medium">MTBF (h)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lineMttrMtbf.lines.map((l) => (
                        <Fragment key={l.line}>
                          <tr
                            className={`border-b border-slate-100 dark:border-slate-800/60 last:border-0 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors ${expandedLine === l.line ? 'bg-slate-50 dark:bg-slate-800/40' : ''}`}
                            onClick={() => handleLineExpand(l.line)}
                            title={expandedLine === l.line ? 'Ocultar equipos' : 'Ver equipos de la línea'}
                          >
                            <td className="py-2.5 pr-3 font-bold text-slate-800 dark:text-slate-100">
                              <span className="inline-flex items-center gap-1">
                                {expandedLine === l.line ? (
                                  <ChevronDown size={14} className="text-slate-400" />
                                ) : (
                                  <ChevronRight size={14} className="text-slate-400" />
                                )}
                                {l.line}
                              </span>
                            </td>
                            <td className="py-2.5 pr-3 text-right text-slate-700 dark:text-slate-200">{l.failures}</td>
                            <td className="py-2.5 pr-3 text-right text-slate-600 dark:text-slate-300">{l.mtbfSample}</td>
                            <td className="py-2.5 pr-3 text-right text-amber-600 dark:text-amber-400">
                              {l.mttrHours !== null ? l.mttrHours.toFixed(2) : '—'}
                            </td>
                            <td className="py-2.5 pr-3 text-right text-emerald-600 dark:text-emerald-400">
                              {l.mtbfHours !== null ? Math.round(l.mtbfHours).toLocaleString('es-MX') : 'Sin fallas'}
                            </td>
                          </tr>
                          {expandedLine === l.line && (
                            <tr className="border-b border-slate-100 dark:border-slate-800/60 bg-slate-50/60 dark:bg-slate-800/20">
                              <td colSpan={5} className="p-3">
                                {isLoadingLineAssets ? (
                                  <div className="py-4 text-center"><Skeleton className="mx-auto h-3 w-32" /></div>
                                ) : lineAssets && lineAssets.line === l.line ? (
                                  lineAssets.assets.length === 0 ? (
                                    <div className="py-4 text-center text-xs text-slate-400 dark:text-slate-500">Sin equipos en esta línea</div>
                                  ) : (
                                    <table className="w-full text-[13px]">
                                      <thead>
                                        <tr className="text-left text-[10px] uppercase tracking-wider text-slate-400 border-b border-slate-200 dark:border-slate-700">
                                          <th className="py-1.5 pr-3 font-medium">Equipo</th>
                                          <th className="py-1.5 pr-3 text-right font-medium">Paros</th>
                                          <th className="py-1.5 pr-3 text-right font-medium">Correctivas</th>
                                          <th className="py-1.5 pr-3 text-right font-medium">MTTR (h)</th>
                                          <th className="py-1.5 pr-3 text-right font-medium">MTBF (h)</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {lineAssets.assets.map((a) => (
                                          <tr
                                            key={a.id}
                                            className="border-b border-slate-100 dark:border-slate-800/50 last:border-0 cursor-pointer hover:bg-white dark:hover:bg-slate-900/40"
                                            onClick={() => handleAssetClick(a.id, a.name, true)}
                                            title="Ver paros de este equipo"
                                          >
                                            <td className="py-1.5 pr-3">
                                              <div className="font-medium text-slate-700 dark:text-slate-200">{a.name}</div>
                                              <div className="text-[10px] text-slate-400">{a.internalCode}</div>
                                            </td>
                                            <td className="py-1.5 pr-3 text-right text-slate-600 dark:text-slate-300">{a.failures}</td>
                                            <td className="py-1.5 pr-3 text-right text-slate-600 dark:text-slate-300">{a.mtbfSample}</td>
                                            <td className="py-1.5 pr-3 text-right text-amber-600 dark:text-amber-400">
                                              {a.mttrHours !== null ? a.mttrHours.toFixed(2) : '—'}
                                            </td>
                                            <td className="py-1.5 pr-3 text-right text-emerald-600 dark:text-emerald-400">
                                              {a.mtbfHours !== null
                                                ? Math.round(a.mtbfHours).toLocaleString('es-MX')
                                                : a.failures > 0
                                                  ? 'No operativo'
                                                  : 'Sin paros'}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  )
                                ) : (
                                  <div className="py-4 text-center text-xs text-slate-400 dark:text-slate-500">No se pudieron cargar los equipos</div>
                                )}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="min-h-[10rem] flex items-center justify-center text-slate-400 dark:text-slate-500 text-sm">
                    Sin datos por línea en el periodo
                  </div>
                )}
              </div>

              <div className="xl:col-span-3 h-80">
                {lineMttrMtbf && lineMttrMtbf.lines.some((l) => l.failures > 0) ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={lineMttrMtbf.lines.map((l) => ({ line: l.line, mttr: l.mttrHours ?? 0, mtbf: l.mtbfHours ?? null }))}
                      margin={{ top: 4, right: 16, left: 8, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border)" />
                      <XAxis dataKey="line" tick={{ fill: 'var(--color-fg-muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
                      <YAxis
                        yAxisId="left"
                        width={44}
                        tick={{ fill: 'var(--color-fg-muted)', fontSize: 12 }}
                        axisLine={false}
                        tickLine={false}
                        label={{ value: 'MTTR (h)', angle: -90, position: 'insideLeft', offset: 0, fill: 'var(--color-fg-muted)', fontSize: 11 }}
                      />
                      <YAxis
                        yAxisId="right"
                        orientation="right"
                        width={56}
                        tick={{ fill: 'var(--color-fg-muted)', fontSize: 12 }}
                        axisLine={false}
                        tickLine={false}
                        label={{ value: 'MTBF (h)', angle: 90, position: 'insideRight', offset: 0, fill: 'var(--color-fg-muted)', fontSize: 11 }}
                      />
                      <Tooltip
                        formatter={(val, name) => [
                          name === 'MTTR (horas)' ? `${Number(val).toFixed(2)} h` : `${Number(val).toFixed(0)} h`,
                          name ?? '',
                        ]}
                        contentStyle={{ borderRadius: 12, border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-fg)', boxShadow: '0 4px 12px rgb(0 0 0 / 0.08)' }}
                      />
                      <Legend verticalAlign="top" height={32} />
                      <Bar yAxisId="left" dataKey="mttr" name="MTTR (horas)" fill="#f59e0b" radius={[4, 4, 0, 0]} barSize={32} />
                      <Line yAxisId="right" dataKey="mtbf" name="MTBF (horas)" stroke="#059669" strokeWidth={2.5} dot={{ r: 4 }} connectNulls={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-slate-400 dark:text-slate-500 text-sm">Sin paros en el periodo</div>
                )}
              </div>
            </div>
          </section>

          <section {...blockProps('top_fallas')} className={`grid grid-cols-1 xl:grid-cols-2 gap-4 ${blockClass('top_fallas')}`}>
            {dragHandle}
            <div className={panelClass}>
              <div className="flex items-center gap-2 mb-4">
                <AlertTriangle className="text-amber-500" size={20} />
                <div>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100">Equipos con más fallas</h3>
                  <p className="text-xs text-slate-400">Correctivas · clic para ver detalle</p>
                </div>
              </div>
              <div className="h-72">
                {topFailingAssets.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={topFailingAssets} layout="vertical" margin={{ left: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" horizontal vertical={false} stroke="var(--color-border)" />
                      <XAxis type="number" allowDecimals={false} tick={{ fill: 'var(--color-fg-muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
                      <YAxis
                        type="category"
                        dataKey="assetName"
                        width={120}
                        tick={{ fill: 'var(--color-fg-muted)', fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(val) => (val.length > 16 ? `${val.slice(0, 16)}…` : val)}
                      />
                      <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-fg)', boxShadow: '0 4px 12px rgb(0 0 0 / 0.08)' }} />
                      <Bar
                        dataKey="count"
                        name="Fallas"
                        fill="#f59e0b"
                        radius={[0, 4, 4, 0]}
                        barSize={18}
                        className="cursor-pointer"
                        onClick={(data: unknown) => {
                          const row = data as { assetId?: string; assetName?: string } | undefined;
                          if (row?.assetId) handleAssetClick(row.assetId, row.assetName ?? '');
                        }}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-slate-400 dark:text-slate-500 text-sm">Sin fallas correctivas</div>
                )}
              </div>
            </div>

            <div className={panelClass}>
              <div className="flex items-center gap-2 mb-4">
                <Database className="text-rose-600 dark:text-rose-400" size={20} />
                <div>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100">Top equipos por costo de refacciones</h3>
                  <p className="text-xs text-slate-400">Consumos de inventario del periodo</p>
                </div>
              </div>
              <div className="h-72">
                {assetCosts.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={assetCosts} layout="vertical" margin={{ left: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" horizontal vertical={false} stroke="var(--color-border)" />
                      <XAxis type="number" tick={{ fill: 'var(--color-fg-muted)', fontSize: 12 }} axisLine={false} tickLine={false} tickFormatter={(v) => formatCurrencyAxis(v)} />
                      <YAxis
                        type="category"
                        dataKey="assetName"
                        width={120}
                        tick={{ fill: 'var(--color-fg-muted)', fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(val) => (val.length > 16 ? `${val.slice(0, 16)}…` : val)}
                      />
                      <Tooltip
                        formatter={(val) => [formatCurrency(Number(val)), 'Costo']}
                        contentStyle={{ borderRadius: 12, border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-fg)', boxShadow: '0 4px 12px rgb(0 0 0 / 0.08)' }}
                      />
                      <Bar dataKey="totalCost" fill="#e11d48" radius={[0, 4, 4, 0]} barSize={18} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-slate-400 dark:text-slate-500 text-sm">Sin consumos registrados en este periodo</div>
                )}
              </div>
            </div>
          </section>

          <section {...blockProps('tecnicos')} className={`grid grid-cols-1 xl:grid-cols-2 gap-4 ${blockClass('tecnicos')}`}>
            {dragHandle}
            <div className={panelClass}>
              <div className="flex items-center gap-2 mb-4">
                <CheckCircle2 className="text-emerald-600 dark:text-emerald-400" size={20} />
                <div>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100">Solicitudes finalizadas por técnico</h3>
                  <p className="text-xs text-slate-400">OT cerradas en el periodo del marco</p>
                </div>
              </div>
              <div className="h-80">
                {techPeriodCompletedChart.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={techPeriodCompletedChart} layout="vertical" margin={{ left: 8, right: 12 }}>
                      <CartesianGrid strokeDasharray="3 3" horizontal vertical={false} stroke="var(--color-border)" />
                      <XAxis
                        type="number"
                        allowDecimals={false}
                        tick={{ fill: 'var(--color-fg-muted)', fontSize: 12 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        type="category"
                        dataKey="name"
                        width={120}
                        tick={{ fill: 'var(--color-fg-muted)', fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        formatter={(val) => [val, 'Finalizadas']}
                        labelFormatter={(_, payload) => payload?.[0]?.payload?.fullName || _}
                        contentStyle={{
                          borderRadius: 12,
                          border: '1px solid var(--color-border)',
                          background: 'var(--color-surface)',
                          color: 'var(--color-fg)',
                          boxShadow: '0 4px 12px rgb(0 0 0 / 0.08)',
                        }}
                      />
                      <Bar dataKey="finalizadas" fill="#059669" radius={[0, 4, 4, 0]} barSize={16} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-slate-400 dark:text-slate-500 text-sm">
                    Sin OT finalizadas en este periodo
                  </div>
                )}
              </div>
            </div>

            <div className={panelClass}>
              <div className="flex items-center gap-2 mb-4">
                <Timer className="text-sky-600 dark:text-sky-400" size={20} />
                <div>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100">Tiempo promedio de labor</h3>
                  <p className="text-xs text-slate-400">
                    Horas de trabajo activo por OT (sin pausas) · periodo
                  </p>
                </div>
              </div>
              <div className="h-80">
                {techPeriodAvgTimeChart.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={techPeriodAvgTimeChart} layout="vertical" margin={{ left: 8, right: 12 }}>
                      <CartesianGrid strokeDasharray="3 3" horizontal vertical={false} stroke="var(--color-border)" />
                      <XAxis
                        type="number"
                        tick={{ fill: 'var(--color-fg-muted)', fontSize: 12 }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v) => `${v}h`}
                      />
                      <YAxis
                        type="category"
                        dataKey="name"
                        width={120}
                        tick={{ fill: 'var(--color-fg-muted)', fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        formatter={(val, _key, item) => [
                          formatHours(Number(val)),
                          `Promedio (${item?.payload?.finalizadas ?? 0} OT)`,
                        ]}
                        labelFormatter={(_, payload) => payload?.[0]?.payload?.fullName || _}
                        contentStyle={{
                          borderRadius: 12,
                          border: '1px solid var(--color-border)',
                          background: 'var(--color-surface)',
                          color: 'var(--color-fg)',
                          boxShadow: '0 4px 12px rgb(0 0 0 / 0.08)',
                        }}
                      />
                      <Bar dataKey="promedio" fill="#0284c7" radius={[0, 4, 4, 0]} barSize={16} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-slate-400 dark:text-slate-500 text-sm text-center px-4">
                    Sin tiempos de labor registrados en OT finalizadas del periodo
                  </div>
                )}
              </div>
            </div>
          </section>

          <section {...blockProps('retrabajo')} className={`grid grid-cols-1 gap-4 ${blockClass('retrabajo')}`}>
            {dragHandle}
            <div className={panelClass}>
              <div className="flex flex-col gap-4 mb-4">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <RefreshCw className="text-rose-600 dark:text-rose-400" size={20} />
                    <div>
                      <h3 className="font-bold text-slate-800 dark:text-slate-100">Equipos con retrabajo</h3>
                      <p className="text-xs text-slate-400 dark:text-slate-500">
                        Misma falla o mismo equipo ≤ {reworkDays} día{reworkDays === 1 ? '' : 's'} · periodo del marco
                      </p>
                    </div>
                  </div>
                  <div className="text-[11px] text-rose-800 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-100 dark:border-rose-900/50 rounded-xl px-3 py-2 max-w-xs">
                    Correctiva finalizada tras otra correctiva cerrada en los {reworkDays} días previos
                    (mismo equipo; mismo problema si está capturado).
                  </div>
                </div>

                <div className="flex flex-col gap-2 rounded-2xl border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Ventana de retrabajo</p>
                    <p className="text-sm text-slate-600 dark:text-slate-400">Define cuántos días hacia atrás se busca una falla previa.</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {REWORK_DAY_PRESETS.map((days) => (
                      <button
                        key={days}
                        type="button"
                        onClick={() => applyReworkDays(days)}
                        className={`rounded-lg px-2.5 py-1.5 text-xs font-bold transition-colors ${
                          reworkDays === days
                            ? 'bg-rose-600 text-white'
                            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700 hover:border-rose-300 hover:text-rose-700 dark:hover:text-rose-400'
                        }`}
                      >
                        {days}d
                      </button>
                    ))}
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        max={90}
                        value={reworkDaysInput}
                        onChange={(e) => setReworkDaysInput(e.target.value)}
                        onBlur={() => applyReworkDays(Number(reworkDaysInput))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') applyReworkDays(Number(reworkDaysInput));
                        }}
                        className="w-16 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-center text-xs font-bold text-slate-700 dark:text-slate-200 outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-500/20"
                        aria-label="Días personalizados de retrabajo"
                      />
                      <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">días</span>
                    </div>
                  </div>
                </div>
              </div>
              {data.metrics.REINCIDENCIA.details && data.metrics.REINCIDENCIA.details.length > 0 ? (
                <div className="overflow-x-auto max-h-80">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 dark:bg-slate-800 text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="text-left px-3 py-2 font-bold">Equipo</th>
                        <th className="text-right px-3 py-2 font-bold">Retrabajos</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {data.metrics.REINCIDENCIA.details.map((asset) => (
                        <tr
                          key={asset.id}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                          onClick={() => handleAssetClick(asset.id, asset.name)}
                        >
                          <td className="px-3 py-2.5 font-medium text-slate-700 dark:text-slate-300">{asset.name}</td>
                          <td className="px-3 py-2.5 text-right">
                            <span className="inline-flex rounded-full bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 px-2.5 py-0.5 text-xs font-bold">
                              {asset.count}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="h-40 flex flex-col items-center justify-center text-slate-400 dark:text-slate-500 text-sm">
                  <CheckCircle2 className="text-emerald-400 mb-2" size={28} />
                  Sin retrabajos en este periodo
                </div>
              )}
            </div>
          </section>
        </div>
      )}
      </FilterScopeFrame>

      {data && data.totalOrders > 0 && (
          <section className={`${panelClass} space-y-5 mt-6`}>
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div className="flex items-center gap-2">
                <Users className="text-sky-600 dark:text-sky-400" size={22} />
                <div>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100">Dashboard de técnicos</h3>
                  <p className="text-xs text-slate-400 dark:text-slate-500">
                    Vista operativa del día y productividad de la semana (lun–dom). No usa el filtro de periodo de arriba.
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl border border-sky-100 dark:border-sky-900/40 bg-sky-50/80 dark:bg-sky-950/30 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-300">
                  <Activity size={14} /> Carga del día
                </div>
                <p className="mt-1 text-2xl font-black text-sky-800 dark:text-sky-200">{techDashSummary.cargaHoy}</p>
                <p className="text-[11px] text-sky-600/80 dark:text-sky-400/80">OT abiertas asignadas</p>
              </div>
              <div className="rounded-xl border border-amber-100 dark:border-amber-900/40 bg-amber-50/80 dark:bg-amber-950/30 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                  <PauseCircle size={14} /> OTs pausadas
                </div>
                <p className="mt-1 text-2xl font-black text-amber-800 dark:text-amber-200">{techDashSummary.pausadas}</p>
                <p className="text-[11px] text-amber-600/80 dark:text-amber-400/80">En espera ahora</p>
              </div>
              <div className="rounded-xl border border-orange-100 dark:border-orange-900/40 bg-orange-50/80 dark:bg-orange-950/30 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-orange-700 dark:text-orange-300">
                  <Timer size={14} /> Tiempo en espera
                </div>
                <p className="mt-1 text-2xl font-black text-orange-800 dark:text-orange-200">
                  {formatHours(techDashSummary.tiempoEspera)}
                </p>
                <p className="text-[11px] text-orange-600/80 dark:text-orange-400/80">Suma relojes detenidos</p>
              </div>
              <div className="rounded-xl border border-emerald-100 dark:border-emerald-900/40 bg-emerald-50/80 dark:bg-emerald-950/30 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                  <CalendarCheck size={14} /> Productividad semanal
                </div>
                <p className="mt-1 text-2xl font-black text-emerald-800 dark:text-emerald-200">
                  {techDashSummary.finalizadasSemana}
                  <span className="ml-1.5 text-sm font-bold text-emerald-600/90 dark:text-emerald-400">
                    · {formatHours(techDashSummary.horasLaborSemana)}
                  </span>
                </p>
                <p className="text-[11px] text-emerald-600/80 dark:text-emerald-400/80">Cerradas · horas de labor</p>
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                  Detalle por técnico
                </h4>
                {techPerformance.length > 0 ? (
                  <div className="overflow-x-auto max-h-80 rounded-xl border border-slate-100 dark:border-slate-800">
                    <table className="w-full min-w-0 table-fixed text-[11px] leading-tight">
                      <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800 text-[9px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="text-left pl-2 pr-1 py-1.5 font-bold w-[28%]" title="Técnico">Técnico</th>
                          <th className="text-right px-0.5 py-1.5 font-bold w-[8%]" title="Carga del día">Hoy</th>
                          <th className="text-right px-0.5 py-1.5 font-bold w-[8%]" title="En espera">Paus</th>
                          <th className="text-right px-0.5 py-1.5 font-bold w-[10%]" title="Tiempo en espera">Esp</th>
                          <th className="text-right px-0.5 py-1.5 font-bold w-[8%]" title="Finalizadas esta semana">Sem</th>
                          <th className="text-right px-0.5 py-1.5 font-bold w-[10%]" title="Horas de labor esta semana">Lab</th>
                          <th className="text-right px-0.5 py-1.5 font-bold w-[8%]" title="Finalizadas en el periodo">Fin</th>
                          <th className="text-right px-0.5 py-1.5 font-bold w-[8%]" title="En proceso">Proc</th>
                          <th className="text-right pl-0.5 pr-2 py-1.5 font-bold w-[8%]" title="Pendientes">Pend</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {techPerformance.map((row) => (
                          <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                            <td className="pl-2 pr-1 py-1.5 font-medium truncate" title={`Ver desempeño de ${row.name}`}>
                              <button type="button" onClick={() => navigate(`/kpis/technicians/${row.id}`, { state: { returnTo: { pathname: location.pathname, search: location.search, hash: location.hash } } })} className="text-left text-emerald-700 hover:underline dark:text-emerald-400">{row.name}</button>
                            </td>
                            <td className="px-0.5 py-1.5 text-right font-semibold text-sky-700 dark:text-sky-400 tabular-nums">
                              {row.CargaHoy ?? 0}
                            </td>
                            <td className="px-0.5 py-1.5 text-right font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
                              {row.Pausadas ?? 0}
                            </td>
                            <td className="px-0.5 py-1.5 text-right text-orange-700 dark:text-orange-400 tabular-nums">
                              {formatHoursCompact(row.TiempoEsperaHoras ?? 0)}
                            </td>
                            <td className="px-0.5 py-1.5 text-right font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                              {row.FinalizadasSemana ?? 0}
                            </td>
                            <td className="px-0.5 py-1.5 text-right text-slate-600 dark:text-slate-300 tabular-nums">
                              {formatHoursCompact(row.HorasLaborSemana ?? 0)}
                            </td>
                            <td className="px-0.5 py-1.5 text-right text-slate-600 dark:text-slate-400 tabular-nums">{row.Finalizadas}</td>
                            <td className="px-0.5 py-1.5 text-right text-sky-600 dark:text-sky-400 tabular-nums">{row.EnProceso}</td>
                            <td className="pl-0.5 pr-2 py-1.5 text-right text-amber-600 dark:text-amber-400 tabular-nums">{row.Pendientes}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="h-40 flex items-center justify-center text-slate-400 dark:text-slate-500 text-sm rounded-xl border border-dashed border-slate-200 dark:border-slate-700">
                    Sin carga asignada
                  </div>
                )}
              </div>

              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                  Productividad semanal (top 8)
                </h4>
                {techWeeklyChart.length > 0 ? (
                  <div className="h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={techWeeklyChart} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border, #e2e8f0)" />
                        <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={28} />
                        <Tooltip
                          formatter={(val, key) =>
                            key === 'horas' ? [formatHours(Number(val)), 'Horas labor'] : [val, 'Finalizadas']
                          }
                          labelFormatter={(_, payload) => payload?.[0]?.payload?.fullName || _}
                          contentStyle={{
                            borderRadius: 12,
                            border: '1px solid var(--color-border)',
                            background: 'var(--color-surface)',
                            color: 'var(--color-fg)',
                            boxShadow: '0 4px 12px rgb(0 0 0 / 0.08)',
                          }}
                        />
                        <Legend />
                        <Bar dataKey="finalizadas" name="Finalizadas" fill="#059669" radius={[4, 4, 0, 0]} barSize={16} />
                        <Bar dataKey="horas" name="Horas labor" fill="#0284c7" radius={[4, 4, 0, 0]} barSize={16} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="h-72 flex items-center justify-center text-slate-400 dark:text-slate-500 text-sm rounded-xl border border-dashed border-slate-200 dark:border-slate-700">
                    Sin cierres esta semana
                  </div>
                )}
              </div>
            </div>
          </section>
      )}

      {selectedFailureAsset && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 print:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Desglose de fallas"
        >
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh] border border-slate-200 dark:border-slate-700">
            <div className="flex justify-between items-start p-5 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
              <div>
                <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <AlertTriangle className="text-amber-500" size={20} />
                  Desglose de fallas
                </h2>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                  Equipo: <span className="font-semibold text-slate-700 dark:text-slate-300">{selectedFailureAsset.name}</span>
                  {failureOrdersParosOnly && (
                    <span className="ml-2 rounded-full bg-amber-100 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 px-2 py-0.5 text-[11px] font-medium">
                      Solo paros (máquina detenida)
                    </span>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedFailureAsset(null)}
                className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg hover:bg-white dark:hover:bg-slate-800"
                aria-label="Cerrar"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-5 overflow-y-auto flex-1">
              {isFetchingOrders ? (
                <div className="py-16 text-center"><Skeleton className="mx-auto h-3 w-40" /></div>
              ) : failureOrders.length > 0 ? (
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-xs uppercase">
                    <tr>
                      <th className="text-left px-3 py-2">Folio</th>
                      <th className="text-left px-3 py-2">Título</th>
                      <th className="text-left px-3 py-2">Estado</th>
                      <th className="text-left px-3 py-2">Fecha</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {failureOrders.map((order) => (
                      <tr key={order.id}>
                        <td className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300">
                          {formatWorkOrderFolio(order.folio)}
                        </td>
                        <td className="px-3 py-2 text-slate-600 dark:text-slate-400">{order.title}</td>
                        <td className="px-3 py-2 text-slate-500 dark:text-slate-400">{order.status}</td>
                        <td className="px-3 py-2 text-slate-500 dark:text-slate-400">
                          {formatDate(order.created_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="py-16 text-center text-slate-400 dark:text-slate-500 text-sm">Sin órdenes para este equipo</div>
              )}
            </div>
          </div>
        </div>
      )}

      {zonesConfigOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 print:hidden">
          <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={() => setZonesConfigOpen(false)} />
          <div className="relative bg-white dark:bg-slate-900 rounded-3xl shadow-2xl w-full max-w-md max-h-[85vh] flex flex-col border border-slate-200 dark:border-slate-700">
            <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex justify-between items-center">
              <div>
                <h3 className="font-bold text-slate-800 dark:text-slate-100">Zonas de respuesta</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Las zonas marcadas filtran TODOS los indicadores de «Indicadores por periodo»: órdenes, finalizadas, MTTR, MTBF, tiempo de respuesta, SLA, backlog, disponibilidad, reincidencia, gráficos, costos, fallas y desempeño por técnico. Si no marcas ninguna, se miden todas.
                </p>
              </div>
              <button onClick={() => setZonesConfigOpen(false)} className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 rounded-lg">
                <X size={18} />
              </button>
            </div>
            <div className="p-5 overflow-y-auto">
              <div className="flex gap-2 mb-3">
                <button
                  type="button"
                  onClick={() => setRespZoneSel(zonesList.map((z) => z.id))}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Marcar todas
                </button>
                <span className="text-slate-300">·</span>
                <button
                  type="button"
                  onClick={() => setRespZoneSel([])}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Ninguna (medir todas)
                </button>
              </div>
              <div className="space-y-1">
                {zonesList.map((z) => (
                  <label
                    key={z.id}
                    className="flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={respZoneSel.includes(z.id)}
                      onChange={() => toggleZoneSel(z.id)}
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span className="text-sm text-slate-700 dark:text-slate-200">{z.name}</span>
                  </label>
                ))}
                {zonesList.length === 0 && (
                  <div className="py-4 text-center"><Skeleton className="mx-auto h-3 w-32" /></div>
                )}
              </div>
            </div>
            <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setZonesConfigOpen(false)}
                className="px-4 py-2 text-sm font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={saveZonesConfig}
                disabled={isSavingZones}
                className="px-5 py-2 text-sm font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl disabled:opacity-60"
              >
                {isSavingZones ? 'Guardando…' : 'Guardar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};