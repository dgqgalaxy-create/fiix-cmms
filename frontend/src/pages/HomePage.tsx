import { SummaryOrdersModal } from '../components/SummaryOrdersModal';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Ban,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Clock,
  Download,
  Flame,
  Gauge,
  LayoutDashboard,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Siren,
  Trophy,
  Users,
  UserX,
  Volume2,
  VolumeX,
  Wrench,
  XCircle,
} from 'lucide-react';
import { PageLoadError } from '../components/PageLoadState';
import { isLikelyServerUnreachable } from '../utils/network';
import { FilterScopeFrame } from '../components/common/FilterScopeFrame';
import { firstDayOfMonthYmd, todayYmd } from '../utils/dateRange';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { getLineStoppageStatus, getWorkOrders, getWorkOrdersSummary } from '../api/workOrders';
import type { LineStoppageStatus, ProductionLine, WorkOrder } from '../api/workOrders';
import { getMaintenancePlans, type MaintenancePlan } from '../api/maintenance';
import { formatWorkOrderFolio } from '../utils/folio';
import { exportPeriodSummaryExcel } from '../utils/periodSummaryExcel';
import { useSocketRefresh } from '../hooks/useSocketRefresh';
import { useAuth } from '../context/AuthContext';
import { useControlRoomAlerts } from '../hooks/useControlRoomAlerts';
import { usePersonnelRoster } from '../hooks/usePersonnelRoster';
import { personnelCurrentStatus, personnelDayStatus } from '../utils/personnelRoster';
import { Modal } from '../components/ui/Modal';
import { notify } from '../utils/feedback';
import { MyDayPanel } from '../components/home/MyDayPanel';
import { asApiError } from '../utils/apiError';
import { appLocale } from '../i18n/locale';

const isOpenWo = (wo: WorkOrder) => wo.status !== 'FINALIZADO' && wo.status !== 'ANULADO';
const PRODUCTION_LINES: ProductionLine[] = ['L1', 'L2', 'L3', 'L4', 'L5'];
const WORKING_SHIFT_CODES = new Set(['D', 'N', 'M', 'D_TE', 'N_TE', 'TE', 'TXT', 'CURSO']);
type SummaryOrdersFilter = {
  status: string;
  title?: string;
  priority?: string;
  unassigned?: boolean;
  openOnly?: boolean;
  startDate?: string;
  endDate?: string;
  maintenanceType?: 'PREVENTIVO' | 'CORRECTIVO' | 'SERVICIO';
};

/** Plant-friendly nudges when the current streak is still below the record. */
const STREAK_ENCOURAGE = [
  'Cada día sin paro suma. Sigamos así.',
  'La línea corre; el récord se acerca.',
  'Mantenimiento firme = producción estable.',
  'Detectar a tiempo evita el siguiente paro.',
  'Hoy también: cero paros correctivos en L1–L5.',
  'La racha crece con prevención y respuesta rápida.',
  'Un día más sin correctivo de paro. Buen trabajo.',
  'El récord se gana en el piso, no en el papel.',
];

const STREAK_CELEBRATE = [
  '¡Récord igualado! Manténganlo.',
  '¡Mejor racha histórica! Así se hace en planta.',
  'Récord en juego: cero paros correctivos. Excelente.',
];

function pickMessage(list: string[], seed = Date.now()): string {
  return list[Math.abs(seed) % list.length]!;
}

export const HomePage = () => {
  const navigate = useNavigate();
  const [summaryFilter, setSummaryFilter] = useState<SummaryOrdersFilter | null>(null);
  const { user, slaEnabled } = useAuth();
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [lineStoppage, setLineStoppage] = useState<LineStoppageStatus | null>(null);
  const [maintenancePlans, setMaintenancePlans] = useState<MaintenancePlan[]>([]);
  const [summaryStartDate, setSummaryStartDate] = useState(firstDayOfMonthYmd());
  const [summaryEndDate, setSummaryEndDate] = useState(todayYmd());
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [summaryExporting, setSummaryExporting] = useState(false);
  const [streakMsgSeed, setStreakMsgSeed] = useState(() => Date.now());
  const [isOnDutyModalOpen, setIsOnDutyModalOpen] = useState(false);
  const { roster: personnelRoster, today: rosterToday, now: rosterNow, failed: rosterFailed, refresh: refreshRoster } = usePersonnelRoster();
  const dashboardAbortRef = useRef<AbortController | null>(null);

  /** Personal programado hoy, utilizado por el resumen de carga de OT. */
  const todayWorking = useMemo(() => {
    if (!personnelRoster) return null;
    const todayShifts = personnelRoster.shifts.filter((shift) =>
      shift.date.slice(0, 10) === rosterToday && WORKING_SHIFT_CODES.has(shift.shift_code),
    );
    if (personnelRoster.shifts.filter((shift) => shift.date.slice(0, 10) === rosterToday).length === 0) return null;
    return new Map(todayShifts.map((shift) => [shift.user_id, shift.user.name]));
  }, [personnelRoster, rosterToday]);

  /**
   * Personal que está EN TURNO EN ESTE MOMENTO (ventanas reales, hora de planta):
   * turno día 07:00–19:00, noche 19:00–07:00, mixto 07:00–16:00 (sábado hasta 12:00)
   * y tiempos extra solo con horas registradas. A las 16:01 el mixto sale del conteo.
   */
  const onDutyPersonnel = useMemo(() => {
    if (!personnelRoster) return [];
    // Igual que el calendario de Horarios: cualquier persona con turno/patrón,
    // sin filtrar por rol ni por is_active (el calendario también las muestra).
    return personnelRoster.technicians
      .map((person) => ({
        ...person,
        status: personnelCurrentStatus(personnelRoster, person.id, new Date(rosterNow)),
      }))
      .filter((person) => person.status.onDuty)
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [personnelRoster, rosterNow]);

  /** Programados hoy según el calendario, con su estado actual (referencia y diagnóstico). */
  const scheduledTodayPersonnel = useMemo(() => {
    if (!personnelRoster) return [];
    return personnelRoster.technicians
      .map((person) => ({
        ...person,
        day: personnelDayStatus(personnelRoster, person.id, rosterToday),
        current: personnelCurrentStatus(personnelRoster, person.id, new Date(rosterNow)),
      }))
      .filter((person) => person.day.scheduled && person.day.kind === 'work')
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [personnelRoster, rosterToday, rosterNow]);
  const scheduledTodayCount = scheduledTodayPersonnel.length;

  const isControlRoomRole =
    user?.role === 'ADMINISTRADOR' || user?.role === 'GESTIONADOR';

  const openOrders = workOrders.filter(isOpenWo);
  const controlCounts = {
    urgentOpen: openOrders.filter((wo) => wo.priority === 'URGENTE').length,
    unassigned: openOrders.filter((wo) => !wo.assigned_technicians?.length).length,
    slaRisk: openOrders.filter((wo) => wo.sla?.overall === 'RISK').length,
    slaBreached: openOrders.filter((wo) => wo.sla?.overall === 'BREACHED').length,
  };

  const { soundEnabled, setSoundEnabled } = useControlRoomAlerts(
    controlCounts,
    isControlRoomRole
  );

  const fetchDashboard = async (backgroundFetch = false) => {
    const ac = new AbortController();
    dashboardAbortRef.current?.abort();
    dashboardAbortRef.current = ac;
    try {
      if (!backgroundFetch) {
        setIsLoading(true);
        setSummary({});
        setLoadError(false);
      }
      const [openOrdersData, periodOrders, summaryData, stoppageData, plansData] =
        await Promise.all([
          getWorkOrders({ openOnly: true }, ac.signal),
          getWorkOrders({ startDate: summaryStartDate || undefined, endDate: summaryEndDate || undefined }, ac.signal),
          getWorkOrdersSummary(summaryStartDate || undefined, summaryEndDate || undefined, ac.signal),
          getLineStoppageStatus(ac.signal),
          getMaintenancePlans().catch(() => [] as MaintenancePlan[]),
        ]);
      if (ac.signal.aborted) return;
      const byId = new Map<string, WorkOrder>();
      for (const wo of [...openOrdersData, ...periodOrders]) byId.set(wo.id, wo);
      setWorkOrders([...byId.values()]);
      setSummary(summaryData);
      setLineStoppage(stoppageData);
      setMaintenancePlans(plansData);
      setLoadError(false);
    } catch (caught) {
      const error = asApiError(caught);
      if (error?.name === 'CanceledError' || error?.code === 'ERR_CANCELED') return;
      console.error('Error fetching dashboard summary', error);
      if (!backgroundFetch) setLoadError(isLikelyServerUnreachable(error));
    } finally {
      if (!backgroundFetch && !ac.signal.aborted) setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboard();
    return () => dashboardAbortRef.current?.abort();
  }, [summaryStartDate, summaryEndDate]);

  // Light rotation of streak encouragement (does not refetch data).
  useEffect(() => {
    const id = window.setInterval(() => setStreakMsgSeed(Date.now()), 45_000);
    return () => window.clearInterval(id);
  }, []);

  useSocketRefresh('refresh_work_orders', () => fetchDashboard(true));
  useSocketRefresh('refresh_notes', () => fetchDashboard(true));
  useSocketRefresh('refresh_inventory', () => fetchDashboard(true));
  useSocketRefresh('refresh_purchase_orders', () => fetchDashboard(true));
  useSocketRefresh('refresh_settings', () => fetchDashboard(true));

  const isInSummaryRange = (workOrder: WorkOrder) => {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(workOrder.created_at));
    const part = (type: string) => parts.find(p => p.type === type)?.value;
    const created = `${part('year')}-${part('month')}-${part('day')}`;
    return (!summaryStartDate || created >= summaryStartDate) && (!summaryEndDate || created <= summaryEndDate);
  };

  const countPendingByPriority = (priority: string) =>
    workOrders.filter(wo => wo.status === 'PENDIENTE' && wo.priority === priority && isInSummaryRange(wo)).length;

  const getTechsTextByStatus = (status: string) => {
    const assignments: Record<string, number> = {};
    workOrders
      .filter(wo => wo.status === status && isInSummaryRange(wo))
      .forEach(wo => wo.assigned_technicians?.forEach(tech => {
        const firstName = tech.name.split(' ')[0];
        assignments[firstName] = (assignments[firstName] || 0) + 1;
      }));

    const phrases = Object.entries(assignments).map(([name, count]) =>
      `${count} Solicitud${count !== 1 ? 'es' : ''} ${name}`,
    );
    if (phrases.length <= 1) return phrases[0] || '';
    const last = phrases.pop();
    return `${phrases.join(', ')} & ${last}`;
  };

  const getParetoData = () => {
    const problems: Record<string, number> = {};
    workOrders.forEach(wo => {
      if (wo.status === 'FINALIZADO' && wo.maintenance_type === 'CORRECTIVO' && (wo as any).failure_problem) {
        const name = (wo as any).failure_problem.name;
        problems[name] = (problems[name] || 0) + 1;
      }
    });
    const sorted = Object.entries(problems)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);
    const total = sorted.reduce((sum, item) => sum + item.count, 0);
    let cumulative = 0;
    return sorted.map(item => {
      cumulative += item.count;
      return {
        name: item.name,
        Frecuencia: item.count,
        PorcentajeAcumulado: total ? (cumulative / total) * 100 : 0,
      };
    }).slice(0, 10);
  };

  const getMaintenanceTypeData = () => {
    const counts = { PREVENTIVO: 0, CORRECTIVO: 0, SERVICIO: 0 };
    workOrders
      .filter(wo => wo.status !== 'ANULADO' && isInSummaryRange(wo))
      .forEach(wo => {
        if (wo.maintenance_type in counts) counts[wo.maintenance_type as keyof typeof counts]++;
      });
    return [
      { name: 'Preventivo', type: 'PREVENTIVO' as const, value: counts.PREVENTIVO, color: '#10b981' },
      { name: 'Correctivo', type: 'CORRECTIVO' as const, value: counts.CORRECTIVO, color: '#f59e0b' },
      { name: 'Servicio', type: 'SERVICIO' as const, value: counts.SERVICIO, color: '#3b82f6' },
    ].filter(item => item.value > 0);
  };

  const totalRecibidas = ['PENDIENTE', 'EN_PROCESO', 'EN_ESPERA', 'FINALIZADO'].reduce((total, status) => total + (summary[status] || 0), 0);
  const paretoData = getParetoData();
  const pieData = getMaintenanceTypeData();
  const maintenanceTotal = pieData.reduce((total, entry) => total + entry.value, 0);
  const urgentCount = countPendingByPriority('URGENTE');
  const normalCount = countPendingByPriority('NORMAL');
  const lowCount = countPendingByPriority('BAJO');
  const activeTechsText = getTechsTextByStatus('EN_PROCESO');
  const pausedTechsText = getTechsTextByStatus('EN_ESPERA');

  const handleExportPeriodSummaryExcel = () => {
    if (summaryExporting) return;
    const periodOrders = workOrders.filter(isInSummaryRange);
    if (periodOrders.length === 0) {
      notify('No hay órdenes en el periodo seleccionado.');
      return;
    }
    setSummaryExporting(true);
    // Permite que el botón muestre «Exportando…» antes de generar el libro.
    window.setTimeout(() => {
      try {
        const maintenance = ['Preventivo', 'Correctivo', 'Servicio'].map((name) => ({
          name,
          value: pieData.find((item) => item.name === name)?.value ?? 0,
        }));
        exportPeriodSummaryExcel({
          startDate: summaryStartDate,
          endDate: summaryEndDate,
          totalRecibidas,
          summary,
          pending: { urgent: urgentCount, normal: normalCount, low: lowCount },
          maintenance,
          orders: periodOrders,
        });
      } catch (error) {
        console.error('Error exporting period summary', error);
        notify('No se pudo exportar el resumen por periodo.');
      } finally {
        setSummaryExporting(false);
      }
    }, 0);
  };

  const openMaintenanceOrders = (entry: { name: string; type: 'PREVENTIVO' | 'CORRECTIVO' | 'SERVICIO' }) => {
    setSummaryFilter({ status: 'TOTAL', title: entry.name, maintenanceType: entry.type, startDate: summaryStartDate, endDate: summaryEndDate });
  };

  const goControlRoom = (query: string) => navigate(`/dashboard?${query}`);

  /** Top 5 planes activos por próxima fecha, con marca de vencidos. */
  const upcomingPlans = maintenancePlans
    .filter((p) => p.is_active)
    .sort(
      (a, b) => new Date(a.next_due_date).getTime() - new Date(b.next_due_date).getTime()
    )
    .slice(0, 5);

  const daysUntil = (iso: string) => {
    const d = new Date(iso);
    d.setHours(0, 0, 0, 0);
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    return Math.round((d.getTime() - now.getTime()) / 86_400_000);
  };

  const formatPlanDue = (iso: string) =>
    new Date(iso).toLocaleDateString(appLocale(), {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  type ShiftTechRow = {
    id: string;
    name: string;
    pendientes: number;
    enProceso: number;
    enEspera: number;
    slaRisk: number;
    slaBreached: number;
    total: number;
  };

  const shiftByTech = useMemo(() => {
    const map = new Map<string, ShiftTechRow>();
    // Si hay horario para hoy, la tabla parte de las personas en turno
    // (aunque no tengan OT, aparecen con 0).
    if (todayWorking) {
      for (const [id, name] of todayWorking) {
        map.set(id, {
          id, name, pendientes: 0, enProceso: 0, enEspera: 0, slaRisk: 0, slaBreached: 0, total: 0,
        });
      }
    }
    for (const wo of workOrders) {
      if (!isOpenWo(wo)) continue;
      const techs = wo.assigned_technicians || [];
      if (techs.length === 0) continue;
      for (const tech of techs) {
        const key = tech.id || tech.name;
        if (todayWorking && !todayWorking.has(key)) continue; // solo personal de hoy
        let row = map.get(key);
        if (!row) {
          row = {
            id: tech.id,
            name: tech.name,
            pendientes: 0,
            enProceso: 0,
            enEspera: 0,
            slaRisk: 0,
            slaBreached: 0,
            total: 0,
          };
          map.set(key, row);
        }
        row.total += 1;
        if (wo.status === 'PENDIENTE') row.pendientes += 1;
        else if (wo.status === 'EN_PROCESO') row.enProceso += 1;
        else if (wo.status === 'EN_ESPERA') row.enEspera += 1;
        if (wo.sla?.overall === 'RISK') row.slaRisk += 1;
        if (wo.sla?.overall === 'BREACHED') row.slaBreached += 1;
      }
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'es'));
  }, [workOrders, todayWorking]);

  const goToShiftRow = () => {
    if (user?.role === 'TECNICO') {
      navigate('/dashboard?tab=mine');
    } else {
      navigate('/dashboard');
    }
  };

  const stoppedByLine = useMemo(() => {
    const map = new Map<ProductionLine, LineStoppageStatus['stoppedLines'][0]['workOrders']>();
    for (const line of PRODUCTION_LINES) map.set(line, []);
    for (const entry of lineStoppage?.stoppedLines || []) {
      map.set(entry.line, entry.workOrders);
    }
    return map;
  }, [lineStoppage]);

  const hasStoppedLines = (lineStoppage?.stoppedLines.length || 0) > 0;
  const daysWithout = lineStoppage?.daysWithoutStoppage;
  const bestStreak = lineStoppage?.bestStreakDays ?? null;
  const atOrBeatingRecord =
    daysWithout != null && bestStreak != null && daysWithout > 0 && daysWithout >= bestStreak;
  const streakMessage =
    daysWithout == null
      ? null
      : atOrBeatingRecord
        ? pickMessage(STREAK_CELEBRATE, streakMsgSeed)
        : pickMessage(STREAK_ENCOURAGE, streakMsgSeed);

  return (
    <>
      {summaryFilter && <SummaryOrdersModal
        key={`${summaryFilter.status}:${summaryFilter.title ?? ''}:${summaryFilter.priority ?? ''}:${summaryFilter.unassigned ?? ''}:${summaryFilter.startDate ?? summaryStartDate}:${summaryFilter.endDate ?? summaryEndDate}`}
        status={summaryFilter.status}
        title={summaryFilter.title}
        priority={summaryFilter.priority}
        unassigned={summaryFilter.unassigned}
        openOnly={summaryFilter.openOnly}
        maintenanceType={summaryFilter.maintenanceType}
        startDate={summaryFilter.startDate ?? summaryStartDate}
        endDate={summaryFilter.endDate ?? summaryEndDate}
        onClose={() => setSummaryFilter(null)}
        onChanged={() => void fetchDashboard(true)}
      />}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-8">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-800 dark:text-slate-100 tracking-tight">Inicio</h1>
          <p className="text-slate-500 dark:text-slate-300 mt-1">Resumen operativo del mantenimiento.</p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/stats/team"
            className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 shadow-sm transition-colors hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
            title="Abrir el tablero de desempeño por técnico"
          >
            <Gauge size={16} />
            Desempeño del equipo
          </Link>
          {isControlRoomRole && (
            <button
              type="button"
              onClick={() => setSoundEnabled(!soundEnabled)}
              className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors shadow-sm ${
                soundEnabled
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-slate-200 bg-white text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
              }`}
              title="Sonido al llegar OT críticas"
            >
              {soundEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
              Sonido al llegar OT críticas
            </button>
          )}
          <button
            onClick={() => fetchDashboard()}
            className="p-2.5 text-slate-500 hover:text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl transition-colors shadow-sm"
            title="Actualizar"
          >
            <RefreshCw size={18} className={isLoading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {user?.role === 'TECNICO' && (user.id || user.userId) && workOrders.length > 0 && (
        <MyDayPanel workOrders={workOrders} userId={(user.id || user.userId) as string} name={user.name} />
      )}

      {loadError && workOrders.length === 0 && !isLoading && (
        <div className="mb-6">
          <PageLoadError onRetry={() => void fetchDashboard()} />
        </div>
      )}

      <FilterScopeFrame
        compact
        title="Resumen por periodo"
        icon={CalendarClock}
        tone="blue"
        hint="El periodo seleccionado se aplica a todas las tarjetas y a la distribución de mantenimiento dentro de este marco."
        toolbar={
          <>
            <div className="flex items-center gap-2">
              <CalendarClock size={18} className="text-slate-500" />
              <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">Filtro para resumen superior:</span>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-500 font-medium">
              Desde:
              <input type="date" value={summaryStartDate} onChange={e => setSummaryStartDate(e.target.value)} className="text-sm px-2 py-1.5 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 rounded-lg text-slate-700 dark:text-slate-200 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20" />
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-500 font-medium">
              Hasta:
              <input type="date" value={summaryEndDate} onChange={e => setSummaryEndDate(e.target.value)} className="text-sm px-2 py-1.5 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 rounded-lg text-slate-700 dark:text-slate-200 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20" />
            </label>
            {summaryStartDate || summaryEndDate ? (
              <button type="button" onClick={() => { setSummaryStartDate(''); setSummaryEndDate(''); }} className="text-xs text-rose-500 hover:text-rose-700 font-medium px-2 py-1 bg-rose-50 rounded-lg">
                Limpiar filtro
              </button>
            ) : (
              <span className="text-xs px-2.5 py-1 bg-blue-50 text-blue-700 font-bold rounded-lg border border-blue-200 flex items-center gap-1.5">
                <Activity size={14} /> Modo Histórico (Viendo Todo)
              </span>
            )}
            <button
              type="button"
              onClick={handleExportPeriodSummaryExcel}
              disabled={isLoading || summaryExporting}
              title="Exporta a Excel el resumen y todas las órdenes del periodo filtrado, no solo lo visible."
              className="ml-auto inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm transition-colors hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-emerald-800 dark:hover:bg-emerald-950/30 dark:hover:text-emerald-300"
            >
              {summaryExporting ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
              <span>{summaryExporting ? 'Exportando…' : 'Excel'}</span>
            </button>
          </>
        }
      >

      <div className="flex flex-col xl:flex-row gap-3 mb-1">
        <div className="flex-1 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-3 2xl:grid-cols-6 gap-2 sm:gap-3">
          <SummaryCard title="Total recibidas" value={totalRecibidas} icon={<LayoutDashboard />} color="slate" emphasized hint="Todas las órdenes creadas en el periodo, sin contar invalidadas" detail={(summaryStartDate || summaryEndDate) ? `${summaryStartDate || 'Sin inicio'} — ${summaryEndDate || 'Sin fin'}` : 'Histórico completo'} onClick={() => setSummaryFilter({ status: 'TOTAL' })} />
          <SummaryCard title="Pendientes" value={summary.PENDIENTE || 0} icon={<Clock />} color="amber" onClick={() => setSummaryFilter({ status: 'PENDIENTE' })} hint="Creadas y aún sin iniciar; se atienden por prioridad y SLA" detail={
            <div className="flex flex-wrap gap-1">
              {urgentCount > 0 && <span className="bg-rose-600 text-white px-1.5 py-0.5 rounded-sm">{urgentCount} URG</span>}
              {normalCount > 0 && <span className="bg-amber-700 text-white px-1.5 py-0.5 rounded-sm">{normalCount} NOR</span>}
              {lowCount > 0 && <span className="bg-emerald-700 text-white px-1.5 py-0.5 rounded-sm">{lowCount} BAJ</span>}
            </div>
          } />
          <SummaryCard title="En Proceso" value={summary.EN_PROCESO || 0} icon={<Wrench />} color="blue" onClick={() => setSummaryFilter({ status: 'EN_PROCESO' })} hint="Con trabajo iniciado y cronómetro corriendo" detail={activeTechsText && `👤 ${activeTechsText}`} />
          <SummaryCard title="Pausadas" value={summary.EN_ESPERA || 0} icon={<AlertCircle />} color="purple" onClick={() => setSummaryFilter({ status: 'EN_ESPERA' })} hint="Detenidas por refacción, otra actividad o autorización" detail={pausedTechsText && `👤 ${pausedTechsText}`} />
          <SummaryCard title="Finalizadas" value={summary.FINALIZADO || 0} icon={<CheckCircle2 />} color="emerald" onClick={() => setSummaryFilter({ status: 'FINALIZADO' })} hint="Cerradas con evidencia; ya no se editan" />
          <SummaryCard title="Invalidadas" value={summary.ANULADO || 0} icon={<XCircle />} color="gray" onClick={() => setSummaryFilter({ status: 'ANULADO' })} hint="Anuladas: no procedían o se duplicaron" />
        </div>

        <div className="relative w-full xl:w-80 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700 bg-gradient-to-br from-white via-slate-50 to-emerald-50/60 dark:from-slate-800 dark:via-slate-800 dark:to-emerald-950/30 p-4 shadow-sm">
          <div className="absolute -right-10 -top-10 h-32 w-32 rounded-full bg-emerald-200/30 blur-2xl dark:bg-emerald-500/10" />
          <div className="relative">
            <div className="mb-2">
              <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">Distribución de mantenimiento</h3>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">Proporción por tipo de orden · toca un segmento o etiqueta para ver sus órdenes</p>
            </div>
          {pieData.length > 0 ? (
            <div className="relative mx-auto h-32 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={pieData}
                    cx="50%"
                    cy="50%"
                    innerRadius={39}
                    outerRadius={54}
                    paddingAngle={4}
                    cornerRadius={6}
                    dataKey="value"
                    stroke="none"
                    onClick={(entry: any) => entry?.type && openMaintenanceOrders(entry)}
                    className="cursor-pointer"
                  >
                    {pieData.map((entry, index) => <Cell key={index} fill={entry.color} />)}
                  </Pie>
                  <Tooltip
                    formatter={(value: any, _name: any, item: any) => [
                      `${value} orden${Number(value) === 1 ? '' : 'es'}`,
                      item.payload.name,
                    ]}
                    wrapperStyle={{ zIndex: 20 }}
                    contentStyle={{ borderRadius: '12px', border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-fg)', boxShadow: '0 8px 20px rgb(15 23 42 / 0.12)' }}
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 z-0 flex flex-col items-center justify-center">
                <span className="text-2xl font-black leading-none text-slate-800 dark:text-white">{maintenanceTotal}</span>
                <span className="mt-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Órdenes</span>
              </div>
            </div>
          ) : (
            <div className="flex h-32 items-center justify-center text-xs text-slate-400">Sin datos para el periodo</div>
          )}
          <div className="space-y-2">
            {pieData.map(entry => {
              const percentage = maintenanceTotal ? Math.round((entry.value / maintenanceTotal) * 100) : 0;
              return (
              <div key={entry.name}>
                <button
                  type="button"
                  onClick={() => openMaintenanceOrders(entry)}
                  className="mb-1 flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-1 py-0.5 text-left hover:bg-slate-100/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:hover:bg-slate-700/50"
                  title={`Ver órdenes ${entry.name.toLowerCase()}s`}
                >
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full shadow-sm" style={{ backgroundColor: entry.color }} />
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">{entry.name}</span>
                  </div>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    {entry.value} <span className="font-medium text-slate-400">· {percentage}%</span>
                  </span>
                </button>
                <div className="h-1 overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-700">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{ width: `${percentage}%`, backgroundColor: entry.color }}
                  />
                </div>
              </div>
              );
            })}
          </div>
          </div>
        </div>
      </div>
      </FilterScopeFrame>

      <section className="mb-6 grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div
          className={`rounded-2xl border p-3 sm:p-4 shadow-sm ${
            hasStoppedLines
              ? 'border-rose-300/90 bg-rose-50/50 dark:border-rose-900/60 dark:bg-rose-950/25'
              : 'border-emerald-200/80 bg-emerald-50/40 dark:border-emerald-900/50 dark:bg-emerald-950/20'
          }`}
        >
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div
              className={`flex items-center gap-2 text-xs font-bold uppercase tracking-wider ${
                hasStoppedLines ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300'
              }`}
            >
              <Ban size={14} className="shrink-0" />
              Líneas paradas
            </div>
            <span className="text-[10px] sm:text-[11px] font-medium text-slate-400 shrink-0">
              Correctivo / Preventivo · L1–L5
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5 mb-2.5">
            {PRODUCTION_LINES.map((line) => {
              const stopped = (stoppedByLine.get(line)?.length || 0) > 0;
              return (
                <span
                  key={line}
                  className={`inline-flex min-w-[2.25rem] items-center justify-center rounded-lg px-2 py-1 text-xs font-black tabular-nums ${
                    stopped
                      ? 'bg-rose-600 text-white shadow-sm animate-value-heartbeat'
                      : 'bg-white/80 text-slate-400 border border-slate-200 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-500'
                  }`}
                  title={stopped ? `${line} detenida` : `${line} sin paro`}
                >
                  {line}
                </span>
              );
            })}
          </div>
          {hasStoppedLines ? (
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {(lineStoppage?.stoppedLines || []).flatMap((entry) =>
                entry.workOrders.map((wo) => (
                  <button
                    key={wo.id}
                    type="button"
                    onClick={() => navigate(`/dashboard?wo=${wo.id}`)}
                    className="w-full text-left rounded-xl border border-rose-200/80 bg-white px-2.5 py-2 hover:border-rose-400 transition-colors dark:border-rose-900 dark:bg-slate-900 dark:hover:border-rose-700"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                          <span className="text-rose-600 dark:text-rose-400 mr-1.5">{entry.line}</span>
                          {formatWorkOrderFolio(wo.folio)} · {wo.title}
                        </p>
                        <p className="text-[10px] text-slate-500 truncate mt-0.5">{wo.assetName}</p>
                      </div>
                      <span className="text-[9px] font-bold uppercase text-rose-600 shrink-0 mt-0.5">Paro</span>
                    </div>
                  </button>
                )),
              )}
            </div>
          ) : (
            <p className="text-sm font-semibold text-emerald-800 dark:text-emerald-300">
              Ninguna línea L1–L5 detenida por correctivo o preventivo
            </p>
          )}
        </div>

        <div className="rounded-2xl border border-amber-200/80 bg-gradient-to-br from-white via-amber-50/40 to-orange-50/50 p-3 sm:p-4 shadow-sm dark:border-amber-900/50 dark:from-slate-900 dark:via-amber-950/20 dark:to-orange-950/20">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
              <Flame size={14} className="shrink-0 text-orange-500" />
              Racha sin paro
            </div>
            <span className="text-[10px] sm:text-[11px] font-medium text-slate-400 shrink-0">
              Solo correctivo
            </span>
          </div>
          <div className="flex items-end justify-between gap-3">
            <div className="flex items-end gap-2 min-w-0">
              {daysWithout === null ? (
                <p className="text-sm font-semibold text-slate-600 dark:text-slate-300 py-1">
                  Sin paros correctivos registrados en L1–L5
                </p>
              ) : (
                <>
                  <PulsingValue
                    value={daysWithout}
                    className={`text-4xl sm:text-5xl font-black leading-none tabular-nums ${
                      atOrBeatingRecord
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-slate-900 dark:text-white'
                    }`}
                  />
                  <span className="pb-1 text-sm font-bold text-slate-500 dark:text-slate-400">
                    día{daysWithout === 1 ? '' : 's'}
                  </span>
                </>
              )}
            </div>
            {bestStreak != null && bestStreak > 0 && (
              <div
                className="shrink-0 text-right rounded-xl border border-amber-200/80 bg-white/70 px-2.5 py-1.5 dark:border-amber-900/50 dark:bg-slate-900/50"
                title="Mayor racha histórica (días entre paros correctivos L1–L5)"
              >
                <div className="flex items-center justify-end gap-1 text-[10px] font-bold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                  <Trophy size={11} className="shrink-0" />
                  Récord
                </div>
                <p className="text-lg font-black leading-none text-slate-800 dark:text-slate-100 tabular-nums mt-0.5">
                  {bestStreak}
                  <span className="ml-0.5 text-[10px] font-bold text-slate-500">d</span>
                </p>
              </div>
            )}
          </div>
          {streakMessage && (
            <p
              className={`mt-2 text-xs font-medium leading-snug ${
                atOrBeatingRecord
                  ? 'text-amber-800 dark:text-amber-200'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {streakMessage}
            </p>
          )}
          {lineStoppage?.lastStoppage && (
            <button
              type="button"
              onClick={() => navigate(`/dashboard?wo=${lineStoppage.lastStoppage!.id}`)}
              className="mt-2.5 w-full text-left rounded-xl border border-amber-200/70 bg-white/70 px-2.5 py-2 hover:border-amber-400 transition-colors dark:border-amber-900/60 dark:bg-slate-900/60"
            >
              <p className="text-[10px] font-bold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                {hasStoppedLines || daysWithout === 0 ? 'Último / actual' : 'Último paro'}
              </p>
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate mt-0.5">
                {lineStoppage.lastStoppage.line} · {formatWorkOrderFolio(lineStoppage.lastStoppage.folio)} ·{' '}
                {lineStoppage.lastStoppage.title}
              </p>
              <p className="text-[10px] text-slate-500 truncate">
                {lineStoppage.lastStoppage.assetName}
                {' · '}
                {new Date(lineStoppage.lastStoppage.created_at).toLocaleDateString(appLocale(), {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                })}
              </p>
            </button>
          )}
        </div>
      </section>

      {/* Próximos mantenimientos preventivos */}
      <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm mb-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <CalendarDays size={20} className="text-blue-600" />
              Próximos mantenimientos
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Planes preventivos activos más cercanos.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/maintenance-plans')}
            className="text-sm font-semibold text-blue-700 hover:text-blue-900 bg-blue-50 hover:bg-blue-100 px-3 py-2 rounded-xl border border-blue-200 transition-colors"
          >
            Ver planes
          </button>
        </div>

        {upcomingPlans.length === 0 ? (
          <p className="text-sm text-slate-400 text-center py-6">
            No hay planes de mantenimiento activos.
          </p>
        ) : (
          <div className="space-y-2">
            {upcomingPlans.map((plan) => {
              const overdue = daysUntil(plan.next_due_date) < 0;
              const dueIn = daysUntil(plan.next_due_date);
              return (
                <button
                  key={plan.id}
                  type="button"
                  onClick={() => navigate('/maintenance-plans')}
                  className={`w-full flex items-center gap-3 text-left px-3 py-2.5 rounded-xl border transition-colors ${
                    overdue
                      ? 'bg-red-50/70 border-red-200 hover:bg-red-100/70 dark:bg-red-950/30 dark:border-red-900/60 dark:hover:bg-red-950/40'
                      : 'bg-slate-50/60 border-transparent hover:bg-slate-100/80 dark:bg-slate-800/40 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                      overdue
                        ? 'bg-red-100 text-red-600 dark:bg-red-900/50 dark:text-red-300'
                        : 'bg-blue-100 text-blue-600 dark:bg-blue-900/50 dark:text-blue-300'
                    }`}
                  >
                    {overdue ? <AlertTriangle size={18} /> : <Wrench size={18} />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {plan.title}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {plan.asset?.name || 'Sin equipo'} · cada{' '}
                      {plan.frequency_value}{' '}
                      {plan.frequency_type === 'DIAS'
                        ? 'día(s)'
                        : plan.frequency_type === 'SEMANAS'
                          ? 'semana(s)'
                          : plan.frequency_type === 'MESES'
                            ? 'mes(es)'
                            : 'año(s)'}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p
                      className={`text-sm font-bold ${
                        overdue
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {formatPlanDue(plan.next_due_date)}
                    </p>
                    <span
                      className={`text-[11px] font-semibold ${
                        overdue
                          ? 'text-red-600 dark:text-red-400'
                          : dueIn === 0
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {overdue
                        ? `Vencido hace ${Math.abs(dueIn)} día(s)`
                        : dueIn === 0
                          ? 'Vence hoy'
                          : `En ${dueIn} día(s)`}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {isControlRoomRole && (
        <section className="mb-6 rounded-2xl border border-rose-200/80 bg-rose-50/40 p-3 sm:p-4 dark:border-rose-900/50 dark:bg-rose-950/20">
          <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300">
            <Siren size={14} />
            Sala de control · atención inmediata
          </div>
          <div className={`grid grid-cols-2 gap-3 ${slaEnabled ? 'lg:grid-cols-5' : 'lg:grid-cols-3'}`}>
            <button
              type="button"
              onClick={() => setSummaryFilter({ status: 'TOTAL', title: 'Urgentes abiertas', priority: 'URGENTE', openOnly: true, startDate: '', endDate: '' })}
              className="rounded-xl border border-rose-200 bg-white p-3 text-left shadow-sm transition hover:border-rose-400 dark:border-rose-900 dark:bg-slate-900"
            >
              <p className="text-[11px] font-semibold uppercase text-rose-600">Urgentes abiertas</p>
              <PulsingValue value={controlCounts.urgentOpen} className="mt-1 text-2xl font-black text-slate-900 dark:text-white" />
            </button>
            <button
              type="button"
              onClick={() => setSummaryFilter({ status: 'TOTAL', title: 'Órdenes abiertas sin asignar', unassigned: true, openOnly: true, startDate: '', endDate: '' })}
              className="rounded-xl border border-amber-200 bg-white p-3 text-left shadow-sm transition hover:border-amber-400 dark:border-amber-900 dark:bg-slate-900"
            >
              <p className="text-[11px] font-semibold uppercase text-amber-700 flex items-center gap-1">
                <UserX size={12} /> Sin asignar
              </p>
              <PulsingValue value={controlCounts.unassigned} className="mt-1 text-2xl font-black text-slate-900 dark:text-white" />
            </button>
            {slaEnabled && (
              <>
                <button
                  type="button"
                  onClick={() => goControlRoom('sla=RISK')}
                  className="rounded-xl border border-orange-200 bg-white p-3 text-left shadow-sm transition hover:border-orange-400 dark:border-orange-900 dark:bg-slate-900"
                >
                  <p className="text-[11px] font-semibold uppercase text-orange-700 flex items-center gap-1">
                    <ShieldAlert size={12} /> SLA en riesgo
                  </p>
                  <PulsingValue value={controlCounts.slaRisk} className="mt-1 text-2xl font-black text-slate-900 dark:text-white" />
                </button>
                <button
                  type="button"
                  onClick={() => goControlRoom('sla=BREACHED')}
                  className="rounded-xl border border-rose-300 bg-white p-3 text-left shadow-sm transition hover:border-rose-500 dark:border-rose-800 dark:bg-slate-900"
                >
                  <p className="text-[11px] font-semibold uppercase text-rose-800">SLA vencido</p>
                  <PulsingValue value={controlCounts.slaBreached} className="mt-1 text-2xl font-black text-slate-900 dark:text-white" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => { setIsOnDutyModalOpen(true); void refreshRoster(); }}
              className="rounded-xl border border-emerald-200 bg-white p-3 text-left shadow-sm transition hover:border-emerald-400 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-emerald-500 dark:border-emerald-900 dark:bg-slate-900"
              aria-label="Ver personal de mantenimiento en turno ahora"
            >
              <p className="text-[11px] font-semibold uppercase text-emerald-700 dark:text-emerald-300">Personal en turno ahora</p>
              {personnelRoster
                ? <PulsingValue value={onDutyPersonnel.length} className="mt-1 text-2xl font-black text-slate-900 dark:text-white" />
                : <span className="mt-1 text-2xl font-black text-slate-900 dark:text-white">—</span>}
              <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                {rosterFailed ? 'Horario no disponible' : !personnelRoster ? 'Consultando horarios…' : `${new Date(`${rosterToday}T12:00:00Z`).toLocaleDateString(appLocale(), { timeZone: 'America/Mexico_City', day: '2-digit', month: '2-digit', year: 'numeric' })} · ${new Date(rosterNow).toLocaleTimeString(appLocale(), { timeZone: 'America/Mexico_City', hour: '2-digit', minute: '2-digit' })} · ${scheduledTodayCount} programado${scheduledTodayCount === 1 ? '' : 's'} hoy`}
              </p>
            </button>
          </div>
        </section>
      )}

      <Modal
        isOpen={isOnDutyModalOpen}
        onClose={() => setIsOnDutyModalOpen(false)}
        title="Personal de mantenimiento en turno ahora"
        description={`${new Date(`${rosterToday}T12:00:00Z`).toLocaleDateString(appLocale(), { timeZone: 'America/Mexico_City', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · Hora de planta`}
        size="md"
        icon={<Users size={20} className="mt-0.5 text-emerald-600 dark:text-emerald-400" />}
      >
        {rosterFailed || !personnelRoster ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            <p>{rosterFailed ? 'No se pudo consultar el horario del personal.' : 'Consultando el horario del personal…'}</p>
            {rosterFailed && <button type="button" onClick={() => void refreshRoster()} className="mt-3 font-bold underline">Reintentar</button>}
          </div>
        ) : scheduledTodayPersonnel.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 text-center text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
            No hay personal programado para hoy en el calendario de Horarios.
          </div>
        ) : (
          <>
            <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
              {onDutyPersonnel.length} en turno ahora de {scheduledTodayCount} programado{scheduledTodayCount === 1 ? '' : 's'} hoy.
            </p>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {[...scheduledTodayPersonnel]
                .sort((a, b) => Number(b.current.onDuty) - Number(a.current.onDuty) || a.name.localeCompare(b.name, 'es'))
                .map((person) => (
                  <li key={person.id} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-800 dark:text-slate-100">{person.name}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {person.role === 'GESTIONADOR' ? 'Gestionador' : person.role === 'ADMINISTRADOR' ? 'Administrador' : 'Técnico'}
                        {' · '}{person.day.label}
                        {!person.current.onDuty && ` · ${person.current.label}`}
                      </p>
                    </div>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${person.current.onDuty ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>
                      {person.current.onDuty ? 'En turno ahora' : 'Fuera de turno'}
                    </span>
                  </li>
                ))}
            </ul>
          </>
        )}
      </Modal>




      {shiftByTech.length > 0 && (
        <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-2.5 sm:p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <div className="mb-2 sm:mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              <Users size={14} className="text-sky-600 shrink-0" />
              Turno actual
            </div>
            <span className="text-[10px] sm:text-[11px] font-medium text-slate-400 shrink-0">
              {shiftByTech.length} en turno
            </span>
          </div>
          <div className="overflow-x-auto max-h-72 sm:max-h-none rounded-lg border border-slate-100 dark:border-slate-800 sm:border-0">
            <table className="w-full min-w-0 table-fixed text-[11px] sm:text-sm leading-tight">
              <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800/95 sm:bg-transparent dark:sm:bg-transparent">
                <tr className="text-[9px] sm:text-[10px] uppercase tracking-wide text-slate-400 border-b border-slate-100 dark:border-slate-800">
                  <th className="py-1.5 pl-1.5 pr-1 sm:pb-2 sm:pr-2 font-semibold text-left w-[36%]" title="Técnico">Técnico</th>
                  <th className="py-1.5 px-0.5 sm:pb-2 sm:px-1 font-semibold text-center w-[12%]" title="Pendientes">Pend</th>
                  <th className="py-1.5 px-0.5 sm:pb-2 sm:px-1 font-semibold text-center w-[12%]" title="En proceso">Proc</th>
                  <th className="py-1.5 px-0.5 sm:pb-2 sm:px-1 font-semibold text-center w-[12%]" title="En espera">Esp</th>
                  {slaEnabled && (
                    <th className="py-1.5 pl-0.5 pr-1.5 sm:pb-2 sm:pl-1 font-semibold text-right w-[28%]" title="SLA">SLA</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {shiftByTech.map((row) => (
                  <tr
                    key={row.id || row.name}
                    onClick={goToShiftRow}
                    className="cursor-pointer border-b border-slate-50 last:border-0 hover:bg-sky-50/70 dark:border-slate-800 dark:hover:bg-sky-950/30 transition-colors active:bg-sky-50 dark:active:bg-sky-950/40"
                  >
                    <td className="py-1.5 sm:py-2 pl-1.5 pr-1 sm:pr-2">
                      <div className="truncate font-semibold text-slate-800 dark:text-slate-100" title={row.name}>
                        {row.name}
                      </div>
                      <div className="text-[9px] sm:text-[10px] font-medium text-slate-400 tabular-nums">{row.total} OT</div>
                    </td>
                    <td className="py-1.5 sm:py-2 px-0.5 sm:px-1 text-center tabular-nums">
                      <span className={row.pendientes ? 'font-bold text-amber-600' : 'text-slate-300'}>{row.pendientes}</span>
                    </td>
                    <td className="py-1.5 sm:py-2 px-0.5 sm:px-1 text-center tabular-nums">
                      <span className={row.enProceso ? 'font-bold text-sky-600' : 'text-slate-300'}>{row.enProceso}</span>
                    </td>
                    <td className="py-1.5 sm:py-2 px-0.5 sm:px-1 text-center tabular-nums">
                      <span className={row.enEspera ? 'font-bold text-violet-600' : 'text-slate-300'}>{row.enEspera}</span>
                    </td>
                    {slaEnabled && (
                      <td className="py-1.5 sm:py-2 pl-0.5 pr-1.5 sm:pl-1 text-right">
                        {(row.slaRisk > 0 || row.slaBreached > 0) ? (
                          <span className="inline-flex flex-wrap justify-end gap-0.5">
                            {row.slaRisk > 0 && (
                              <span
                                className="rounded bg-orange-100 px-1 py-0.5 text-[9px] sm:text-[10px] font-bold text-orange-700 dark:bg-orange-950/50 dark:text-orange-300"
                                title={`${row.slaRisk} en riesgo`}
                              >
                                {row.slaRisk}R
                              </span>
                            )}
                            {row.slaBreached > 0 && (
                              <span
                                className="rounded bg-rose-100 px-1 py-0.5 text-[9px] sm:text-[10px] font-bold text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
                                title={`${row.slaBreached} vencidas`}
                              >
                                {row.slaBreached}V
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-300">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {paretoData.length > 0 && (
        <div className="mb-6 bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
          <h2 className="text-lg font-bold text-slate-800 mb-4 flex items-center gap-2">
            <Activity size={20} className="text-orange-600" />
            Top Problemas Frecuentes (Correctivo)
          </h2>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={paretoData} margin={{ top: 20, right: 20, bottom: 20, left: 20 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="name" stroke="#64748b" fontSize={12} tickLine={false} axisLine={false} />
                <YAxis yAxisId="left" stroke="#64748b" fontSize={12} tickLine={false} axisLine={false} />
                <YAxis yAxisId="right" orientation="right" stroke="#f97316" fontSize={12} tickLine={false} axisLine={false} tickFormatter={value => `${value}%`} />
                <Tooltip
                  contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                  formatter={(value: any, name: any) => [name === 'PorcentajeAcumulado' ? `${Number(value).toFixed(1)}%` : value, name === 'PorcentajeAcumulado' ? '% Acumulado' : name]}
                />
                <Legend />
                <Bar yAxisId="left" dataKey="Frecuencia" barSize={40} fill="#3b82f6" radius={[4, 4, 0, 0]} />
                <Line yAxisId="right" type="monotone" dataKey="PorcentajeAcumulado" stroke="#f97316" strokeWidth={3} dot={{ r: 4, fill: '#f97316', strokeWidth: 2, stroke: '#fff' }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}




    </>
  );
};

const cardColors: Record<string, string> = {
  slate: 'bg-slate-900 text-white border-slate-900',
  amber: 'bg-gradient-to-br from-amber-500 to-orange-500 text-white border-transparent shadow-[0_0_15px_rgba(245,158,11,0.5)]',
  blue: 'bg-white dark:bg-slate-800 text-blue-600 border-blue-100',
  purple: 'bg-white dark:bg-slate-800 text-purple-600 border-purple-100',
  emerald: 'bg-white dark:bg-slate-800 text-emerald-600 border-emerald-100',
  gray: 'bg-slate-50 dark:bg-slate-800 text-slate-500 border-slate-200',
};

/** One gentle scale pulse when a numeric value changes (skips first mount). */
const PulsingValue = ({ value, className }: { value?: number | undefined; className?: string }) => {
  const [pulse, setPulse] = useState(false);
  const mountedRef = useRef(false);
  const prevRef = useRef(value);

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      prevRef.current = value;
      return;
    }
    if (prevRef.current === value) return;
    prevRef.current = value;
    setPulse(true);
    const t = window.setTimeout(() => setPulse(false), 500);
    return () => window.clearTimeout(t);
  }, [value]);

  return (
    <span className={`inline-block origin-left ${className || ''} ${pulse ? 'animate-value-heartbeat' : ''}`}>
      {value}
    </span>
  );
};

const SummaryCard = ({ title, value, icon, color, onClick, detail, hint, emphasized = false }: {
  title: string;
  value: number;
  icon: ReactNode;
  color: string;
  onClick?: () => void;
  detail?: ReactNode;
  hint?: string;
  emphasized?: boolean;
}) => {
  const className = `text-left p-2.5 sm:p-3 rounded-2xl border flex flex-col relative overflow-hidden group shadow-sm min-h-[104px] ${onClick ? 'cursor-pointer transition-all hover:scale-[1.03]' : 'cursor-default'} ${cardColors[color]}`;
  const content = (
    <>
    <div className="absolute -right-2 -top-2 opacity-20 group-hover:scale-110 transition-transform [&>svg]:w-16 [&>svg]:h-16">{icon}</div>
    <div className="relative z-10 h-full flex flex-col">
      <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider leading-tight h-6">{title}</span>
      <PulsingValue
        value={value}
        className={`${emphasized ? 'text-[1.75rem] sm:text-4xl' : 'text-2xl sm:text-3xl'} font-black ${color === 'slate' || color === 'amber' ? 'text-white' : 'text-slate-800 dark:text-slate-100'}`}
      />
      {hint && <span className="text-[9px] sm:text-[10px] font-medium opacity-70 leading-tight mt-0.5">{hint}</span>}
      {detail && <div className="mt-auto pt-2 text-[10px] font-semibold leading-tight line-clamp-2">{detail}</div>}
    </div>
    </>
  );

  return onClick ? (
    <button type="button" onClick={onClick} className={className} title={hint}>{content}</button>
  ) : (
    <div className={className} title={hint}>{content}</div>
  );
};
