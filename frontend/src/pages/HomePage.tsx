import { SummaryOrdersModal } from '../components/SummaryOrdersModal';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Ban,
  BadgeCheck,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Clock,
  Download,
  Flame,
  Gauge,
  Hourglass,
  LayoutDashboard,
  Loader2,
  Package,
  PlusCircle,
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
  Truck,
  CalendarX,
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
import { getHomeOverview, type HomeOverview } from '../api/home';
import { appLocale } from '../i18n/locale';

const isOpenWo = (wo: WorkOrder) => wo.status !== 'FINALIZADO' && wo.status !== 'ANULADO';
const PRODUCTION_LINES: ProductionLine[] = ['L1', 'L2', 'L3', 'L4', 'L5'];
const WORKING_SHIFT_CODES = new Set(['D', 'N', 'M', 'D_TE', 'N_TE', 'TE', 'TXT', 'CURSO']);
type SummaryOrdersFilter = {
  status: string;
  title?: string;
  priority?: string;
  unassigned?: boolean;
  approvalPending?: boolean;
  completedOn?: string;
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

const PERIOD_OPEN_KEY = 'home.periodSummaryOpen';

function pickMessage(list: string[], seed = Date.now()): string {
  return list[Math.abs(seed) % list.length]!;
}

export const HomePage = () => {
  const navigate = useNavigate();
  const [summaryFilter, setSummaryFilter] = useState<SummaryOrdersFilter | null>(null);
  const { user, slaEnabled, hasPermission } = useAuth();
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
  const [overview, setOverview] = useState<HomeOverview | null>(null);
  /** «Resumen del periodo» abierto o plegado; se recuerda por navegador (técnicos lo ven plegado al inicio). */
  const [periodOpen, setPeriodOpen] = useState(() => {
    const saved = window.localStorage.getItem(PERIOD_OPEN_KEY);
    return saved === null ? user?.role !== 'TECNICO' : saved === '1';
  });
  const togglePeriod = () => {
    setPeriodOpen((open) => {
      window.localStorage.setItem(PERIOD_OPEN_KEY, open ? '0' : '1');
      return !open;
    });
  };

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
      const [openOrdersData, periodOrders, summaryData, stoppageData, plansData, overviewData] =
        await Promise.all([
          getWorkOrders({ openOnly: true }, ac.signal),
          getWorkOrders({ startDate: summaryStartDate || undefined, endDate: summaryEndDate || undefined }, ac.signal),
          getWorkOrdersSummary(summaryStartDate || undefined, summaryEndDate || undefined, ac.signal),
          getLineStoppageStatus(ac.signal),
          getMaintenancePlans().catch(() => [] as MaintenancePlan[]),
          getHomeOverview(ac.signal).catch(() => null),
        ]);
      if (ac.signal.aborted) return;
      const byId = new Map<string, WorkOrder>();
      for (const wo of [...openOrdersData, ...periodOrders]) byId.set(wo.id, wo);
      setWorkOrders([...byId.values()]);
      setSummary(summaryData);
      setLineStoppage(stoppageData);
      setMaintenancePlans(plansData);
      if (overviewData) setOverview(overviewData);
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
  useSocketRefresh('refresh_checklists', () => fetchDashboard(true));
  useSocketRefresh('refresh_maintenance', () => fetchDashboard(true));
  useSocketRefresh('refresh_approvals', () => fetchDashboard(true));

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
      if (wo.status === 'FINALIZADO' && wo.maintenance_type === 'CORRECTIVO' && wo.failure_problem) {
        const name = wo.failure_problem.name;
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
  const periodRangeText = (summaryStartDate || summaryEndDate) ? `${summaryStartDate || 'Sin inicio'} — ${summaryEndDate || 'Sin fin'}` : 'Histórico completo';

  const canApprove = hasPermission('APPROVE_WORK_ORDERS');
  const todayLabel = new Date(`${rosterToday}T12:00:00Z`).toLocaleDateString(appLocale(), {
    timeZone: 'America/Mexico_City',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  const onDutyLabel = rosterFailed
    ? 'Horario no disponible'
    : !personnelRoster
      ? 'Consultando horarios…'
      : `${onDutyPersonnel.length} en turno ahora`;

  /**
   * «Requiere atención ahora»: solo lo que tiene algo que hacer (cifra > 0). Sala de control
   * (admin/gestionador) ve todo; el resto, lo que le toca a cualquiera en planta.
   */
  type AttentionItem = {
    key: string;
    label: string;
    count?: number;
    tone: 'rose' | 'orange' | 'amber' | 'violet' | 'sky';
    icon: ReactNode;
    onClick: () => void;
  };
  const attention: AttentionItem[] = [];
  if (isControlRoomRole && slaEnabled && controlCounts.slaBreached > 0) {
    attention.push({ key: 'sla-breached', label: 'SLA vencido', count: controlCounts.slaBreached, tone: 'rose', icon: <Siren size={16} />, onClick: () => goControlRoom('sla=BREACHED') });
  }
  if (isControlRoomRole && controlCounts.urgentOpen > 0) {
    attention.push({ key: 'urgent', label: 'Urgentes abiertas', count: controlCounts.urgentOpen, tone: 'rose', icon: <Flame size={16} />, onClick: () => setSummaryFilter({ status: 'TOTAL', title: 'Urgentes abiertas', priority: 'URGENTE', openOnly: true, startDate: '', endDate: '' }) });
  }
  if (isControlRoomRole && controlCounts.unassigned > 0) {
    attention.push({ key: 'unassigned', label: 'Sin asignar', count: controlCounts.unassigned, tone: 'amber', icon: <UserX size={16} />, onClick: () => setSummaryFilter({ status: 'TOTAL', title: 'Órdenes abiertas sin asignar', unassigned: true, openOnly: true, startDate: '', endDate: '' }) });
  }
  if (isControlRoomRole && slaEnabled && controlCounts.slaRisk > 0) {
    attention.push({ key: 'sla-risk', label: 'SLA en riesgo', count: controlCounts.slaRisk, tone: 'orange', icon: <ShieldAlert size={16} />, onClick: () => goControlRoom('sla=RISK') });
  }
  if (overview && overview.pm_overdue > 0) {
    attention.push({ key: 'pm-overdue', label: 'Preventivos vencidos', count: overview.pm_overdue, tone: 'rose', icon: <CalendarDays size={16} />, onClick: () => navigate('/maintenance-plans') });
  }
  if (overview && overview.pm_due_today > 0) {
    attention.push({ key: 'pm-today', label: 'Preventivos vencen hoy', count: overview.pm_due_today, tone: 'amber', icon: <CalendarClock size={16} />, onClick: () => navigate('/maintenance-plans') });
  }
  if (overview?.checklist_today && (!overview.checklist_today.exists || overview.checklist_today.status === 'DRAFT')) {
    attention.push({
      key: 'checklist',
      label: overview.checklist_today.exists ? 'Checklist de hoy sin enviar' : 'Checklist de hoy sin iniciar',
      tone: 'sky',
      icon: <ClipboardCheck size={16} />,
      onClick: () => navigate('/checklists'),
    });
  }
  if (overview?.low_stock) {
    attention.push({ key: 'low-stock', label: 'Repuestos bajo mínimo', count: overview.low_stock, tone: 'orange', icon: <Package size={16} />, onClick: () => navigate('/inventory?lowStock=1') });
  }
  if (overview?.late_purchases && hasPermission('MANAGE_PURCHASES')) {
    attention.push({ key: 'late-purchases', label: 'Compras atrasadas', count: overview.late_purchases, tone: 'rose', icon: <Truck size={16} />, onClick: () => navigate('/purchase-orders?late=1') });
  }
  if (overview?.pm_parts_short) {
    attention.push({ key: 'pm-parts', label: 'Repuestos para preventivos', count: overview.pm_parts_short, tone: 'orange', icon: <Package size={16} />, onClick: () => navigate('/maintenance-plans?parts=1') });
  }
  if (overview?.coverage_gaps && (isControlRoomRole || hasPermission('MANAGE_SHIFTS'))) {
    attention.push({ key: 'coverage', label: 'Días sin técnico (7 días)', count: overview.coverage_gaps, tone: 'rose', icon: <CalendarX size={16} />, onClick: () => navigate('/roster') });
  }
  if ((isControlRoomRole || canApprove) && overview && overview.approvals_pending > 0) {
    attention.push({ key: 'approvals', label: 'Esperando aprobación', count: overview.approvals_pending, tone: 'violet', icon: <BadgeCheck size={16} />, onClick: () => setSummaryFilter({ status: 'TOTAL', title: 'Esperando aprobación', approvalPending: true, openOnly: true, startDate: '', endDate: '' }) });
  }
  const attentionReady = Boolean(overview) && !isLoading;

  /** Fila «Hoy». */
  const inProgressNow = openOrders.filter((wo) => wo.status === 'EN_PROCESO');
  const inProgressNames = [...new Set(inProgressNow.flatMap((wo) => (wo.assigned_technicians || []).map((tech) => tech.name.split(' ')[0])))];
  const oldestOpen = overview?.oldest_open ?? null;

  return (
    <>
      {summaryFilter && <SummaryOrdersModal
        key={`${summaryFilter.status}:${summaryFilter.title ?? ''}:${summaryFilter.priority ?? ''}:${summaryFilter.unassigned ?? ''}:${summaryFilter.approvalPending ?? ''}:${summaryFilter.completedOn ?? ''}:${summaryFilter.startDate ?? summaryStartDate}:${summaryFilter.endDate ?? summaryEndDate}`}
        status={summaryFilter.status}
        title={summaryFilter.title}
        priority={summaryFilter.priority}
        unassigned={summaryFilter.unassigned}
        approvalPending={summaryFilter.approvalPending}
        completedOn={summaryFilter.completedOn}
        openOnly={summaryFilter.openOnly}
        maintenanceType={summaryFilter.maintenanceType}
        startDate={summaryFilter.startDate ?? summaryStartDate}
        endDate={summaryFilter.endDate ?? summaryEndDate}
        onClose={() => setSummaryFilter(null)}
        onChanged={() => void fetchDashboard(true)}
      />}
      <div className="mb-5 flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-800 dark:text-slate-100 tracking-tight">Inicio</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-500 dark:text-slate-300">
            <span className="first-letter:uppercase">{todayLabel}</span>
            <span aria-hidden className="text-slate-300 dark:text-slate-600">·</span>
            <button
              type="button"
              onClick={() => { setIsOnDutyModalOpen(true); void refreshRoster(); }}
              className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
              title="Ver personal de mantenimiento en turno ahora"
            >
              <Users size={13} aria-hidden />
              {onDutyLabel}
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/stats/team"
            className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 shadow-sm transition-colors hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
            title="Abrir el tablero de desempeño por técnico"
          >
            <Gauge size={16} />
            <span className="sm:hidden">Desempeño</span>
            <span className="hidden sm:inline">Desempeño del equipo</span>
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
              <span className="sm:hidden">Sonido</span>
              <span className="hidden sm:inline">Sonido al llegar OT críticas</span>
            </button>
          )}
          <button
            onClick={() => fetchDashboard()}
            className="p-2.5 text-slate-500 hover:text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl transition-colors shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800"
            title="Actualizar"
          >
            <RefreshCw size={18} className={isLoading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {user?.role === 'TECNICO' && (user.id || user.userId) && !isLoading && (
        <MyDayPanel workOrders={workOrders} userId={(user.id || user.userId) as string} name={user.name} />
      )}

      {loadError && workOrders.length === 0 && !isLoading && (
        <div className="mb-6">
          <PageLoadError onRetry={() => void fetchDashboard()} />
        </div>
      )}

      {/* Requiere atención ahora */}
      {attentionReady && (
        attention.length > 0 ? (
          <section aria-labelledby="home-attention-title" className="mb-5 rounded-2xl border border-rose-200/80 bg-rose-50/50 p-3 sm:p-4 dark:border-rose-900/50 dark:bg-rose-950/20">
            <h2 id="home-attention-title" className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300">
              <Siren size={14} aria-hidden />
              Requiere atención ahora
            </h2>
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
              {attention.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={item.onClick}
                  className={`flex min-w-0 items-center gap-2.5 rounded-xl border bg-white px-3 py-2 text-left shadow-sm transition hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:bg-slate-900 ${ATTENTION_TONE[item.tone]}`}
                >
                  <span className="shrink-0" aria-hidden>{item.icon}</span>
                  {item.count !== undefined && (
                    <PulsingValue value={item.count} className="text-xl font-black leading-none tabular-nums text-slate-900 dark:text-white" />
                  )}
                  <span className="min-w-0 text-xs font-semibold leading-tight">{item.label}</span>
                </button>
              ))}
            </div>
          </section>
        ) : (
          <section className="mb-5 flex items-center gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50/60 px-4 py-3 text-sm font-semibold text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/25 dark:text-emerald-300">
            <CheckCircle2 size={18} aria-hidden className="shrink-0" />
            Todo en orden: nada requiere atención inmediata.
          </section>
        )
      )}

      {/* Hoy */}
      {overview && (
        <section aria-label="Hoy" className="mb-5 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
          <TodayTile
            icon={<PlusCircle size={18} className="text-sky-600 dark:text-sky-400" />}
            label="Creadas hoy"
            value={overview.created_today}
            onClick={() => setSummaryFilter({ status: 'TOTAL', title: 'Creadas hoy', startDate: overview.today, endDate: overview.today })}
          />
          <TodayTile
            icon={<CheckCircle2 size={18} className="text-emerald-600 dark:text-emerald-400" />}
            label="Cerradas hoy"
            value={overview.closed_today}
            onClick={() => setSummaryFilter({ status: 'FINALIZADO', title: 'Cerradas hoy', completedOn: overview.today, startDate: '', endDate: '' })}
          />
          <TodayTile
            icon={<Wrench size={18} className="text-blue-600 dark:text-blue-400" />}
            label="En proceso ahora"
            value={inProgressNow.length}
            detail={inProgressNames.length ? inProgressNames.join(', ') : undefined}
            onClick={() => setSummaryFilter({ status: 'EN_PROCESO', title: 'En proceso ahora', openOnly: true, startDate: '', endDate: '' })}
          />
          <TodayTile
            icon={<Hourglass size={18} className={oldestOpen && oldestOpen.days >= 7 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500'} />}
            label="Abierta más antigua"
            value={oldestOpen ? oldestOpen.days : undefined}
            valueText={oldestOpen ? `${oldestOpen.days} d` : '—'}
            detail={oldestOpen ? `${formatWorkOrderFolio(oldestOpen.folio)} · ${oldestOpen.title}` : 'Sin órdenes abiertas'}
            onClick={oldestOpen ? () => navigate(`/dashboard?wo=${oldestOpen.id}`) : undefined}
          />
        </section>
      )}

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

      {shiftByTech.length > 0 && (
        <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-2.5 sm:p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <div className="mb-2 sm:mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              <Users size={14} className="text-sky-600 shrink-0" />
              Turno actual
            </div>
            <span className="text-[10px] sm:text-[11px] font-medium text-slate-400 shrink-0">
              {`${shiftByTech.length} con turno hoy`}
            </span>
          </div>
          <div className="overflow-x-auto max-h-72 sm:max-h-none rounded-lg border border-slate-100 dark:border-slate-800 sm:border-0">
            <table className="w-full min-w-0 table-fixed text-[11px] sm:text-sm leading-tight">
              <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800/95 sm:bg-transparent dark:sm:bg-transparent">
                <tr className="text-[9px] sm:text-[10px] uppercase tracking-wide text-slate-400 border-b border-slate-100 dark:border-slate-800">
                  <th className="py-1.5 pl-1.5 pr-1 sm:pb-2 sm:pr-2 font-semibold text-left w-[34%] sm:w-[28%]" title="Técnico">Técnico</th>
                  <th className="py-1.5 px-0.5 sm:pb-2 sm:px-1 font-semibold text-center w-[12%] sm:w-[14%]" title="Pendientes"><span className="sm:hidden">Pend</span><span className="hidden sm:inline">Pendientes</span></th>
                  <th className="py-1.5 px-0.5 sm:pb-2 sm:px-1 font-semibold text-center w-[12%] sm:w-[14%]" title="En proceso"><span className="sm:hidden">Proc</span><span className="hidden sm:inline">En proceso</span></th>
                  <th className="py-1.5 px-0.5 sm:pb-2 sm:px-1 font-semibold text-center w-[12%] sm:w-[14%]" title="En espera"><span className="sm:hidden">Esp</span><span className="hidden sm:inline">En espera</span></th>
                  {slaEnabled && (
                    <th className="py-1.5 pl-0.5 pr-1.5 sm:pb-2 sm:pl-1 font-semibold text-right w-[28%] sm:w-[30%]" title="SLA">SLA</th>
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
                                <span className="sm:hidden">{`${row.slaRisk}R`}</span>
                                <span className="hidden sm:inline">{`${row.slaRisk} en riesgo`}</span>
                              </span>
                            )}
                            {row.slaBreached > 0 && (
                              <span
                                className="rounded bg-rose-100 px-1 py-0.5 text-[9px] sm:text-[10px] font-bold text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
                                title={`${row.slaBreached} vencida${row.slaBreached === 1 ? '' : 's'}`}
                              >
                                <span className="sm:hidden">{`${row.slaBreached}V`}</span>
                                <span className="hidden sm:inline">{`${row.slaBreached} vencida${row.slaBreached === 1 ? '' : 's'}`}</span>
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
          {slaEnabled && <p className="mt-1.5 text-[10px] text-slate-400 sm:hidden">SLA: R = en riesgo · V = vencidas</p>}
        </section>
      )}

      {!periodOpen ? (
        <button
          type="button"
          onClick={togglePeriod}
          aria-expanded={false}
          className="mb-6 flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border-2 border-blue-200/80 bg-blue-50/30 px-4 py-3 text-left transition-colors hover:bg-blue-50/70 dark:border-blue-900/70 dark:bg-blue-950/10 dark:hover:bg-blue-950/30"
        >
          <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-300">
            <CalendarClock size={14} aria-hidden />
            Resumen por periodo
          </span>
          <span className="text-xs text-slate-500 dark:text-slate-400">{periodRangeText}</span>
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">{`${totalRecibidas} órdenes`}</span>
          <span className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-blue-700 dark:text-blue-300">
            Mostrar
            <ChevronDown size={16} aria-hidden />
          </span>
        </button>
      ) : (
      <FilterScopeFrame
        compact
        title="Resumen por periodo"
        icon={CalendarClock}
        tone="blue"
        hint="El periodo seleccionado se aplica a todas las tarjetas y a la distribución de mantenimiento dentro de este marco."
        toolbar={
          <>
            <div className="hidden sm:flex items-center gap-2">
              <CalendarClock size={18} className="text-slate-500" />
              <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">Filtro para resumen superior:</span>
            </div>
            <label className="flex min-w-0 w-[calc(50%-0.25rem)] sm:w-auto items-center gap-1.5 sm:gap-2 text-xs text-slate-500 font-medium">
              Desde:
              <input type="date" value={summaryStartDate} onChange={e => setSummaryStartDate(e.target.value)} className="min-w-0 flex-1 sm:flex-none text-xs sm:text-sm px-1 sm:px-2 py-1.5 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 rounded-lg text-slate-700 dark:text-slate-200 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20" />
            </label>
            <label className="flex min-w-0 w-[calc(50%-0.25rem)] sm:w-auto items-center gap-1.5 sm:gap-2 text-xs text-slate-500 font-medium">
              Hasta:
              <input type="date" value={summaryEndDate} onChange={e => setSummaryEndDate(e.target.value)} className="min-w-0 flex-1 sm:flex-none text-xs sm:text-sm px-1 sm:px-2 py-1.5 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 rounded-lg text-slate-700 dark:text-slate-200 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20" />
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
            <button
              type="button"
              onClick={togglePeriod}
              aria-expanded
              title="Plegar el resumen por periodo"
              className="inline-flex items-center gap-1 rounded-lg px-2 py-2 text-sm font-semibold text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              Ocultar
              <ChevronDown size={16} aria-hidden className="rotate-180" />
            </button>
          </>
        }
      >

      <div className="flex flex-col xl:flex-row gap-3 mb-1">
        <div className="w-full flex-1 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-3 2xl:grid-cols-6 gap-2 sm:gap-3 xl:self-start">
          <SummaryCard title="Total recibidas" value={totalRecibidas} icon={<LayoutDashboard />} color="slate" emphasized hint="Todas las órdenes creadas en el periodo, sin contar invalidadas" detail={periodRangeText} onClick={() => setSummaryFilter({ status: 'TOTAL' })} />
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
                    onClick={(entry: unknown) => {
                      const slice = entry as Parameters<typeof openMaintenanceOrders>[0] | undefined;
                      if (slice?.type) openMaintenanceOrders(slice);
                    }}
                    className="cursor-pointer"
                  >
                    {pieData.map((entry, index) => <Cell key={index} fill={entry.color} />)}
                  </Pie>
                  <Tooltip
                    formatter={(value: unknown, _name: unknown, item: unknown) => [
                      `${value} orden${Number(value) === 1 ? '' : 'es'}`,
                      (item as { payload?: { name?: string } }).payload?.name,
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
      )}

      {/* Próximos mantenimientos preventivos */}
      <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm mb-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <CalendarDays size={20} className="text-blue-600" />
              Próximos mantenimientos
              {overview && overview.pm_overdue > 0 && (
                <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">{`${overview.pm_overdue} vencido${overview.pm_overdue === 1 ? '' : 's'}`}</span>
              )}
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

      {paretoData.length > 0 && (
        <div className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <h2 className="mb-4 flex items-center gap-2 text-lg font-bold text-slate-800 dark:text-slate-100">
            <Activity size={20} className="text-orange-600" />
            Problemas frecuentes (correctivo)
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
                  formatter={(value: unknown, name: unknown) => [name === 'PorcentajeAcumulado' ? `${Number(value).toFixed(1)}%` : String(value), name === 'PorcentajeAcumulado' ? '% Acumulado' : String(name)]}
                />
                <Legend />
                <Bar yAxisId="left" dataKey="Frecuencia" barSize={40} fill="#3b82f6" radius={[4, 4, 0, 0]} />
                <Line yAxisId="right" type="monotone" dataKey="PorcentajeAcumulado" stroke="#f97316" strokeWidth={3} dot={{ r: 4, fill: '#f97316', strokeWidth: 2, stroke: '#fff' }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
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
    </>
  );
};

const ATTENTION_TONE: Record<'rose' | 'orange' | 'amber' | 'violet' | 'sky', string> = {
  rose: 'border-rose-200 text-rose-700 hover:border-rose-400 dark:border-rose-900 dark:text-rose-300',
  orange: 'border-orange-200 text-orange-700 hover:border-orange-400 dark:border-orange-900 dark:text-orange-300',
  amber: 'border-amber-200 text-amber-700 hover:border-amber-400 dark:border-amber-900 dark:text-amber-300',
  violet: 'border-violet-200 text-violet-700 hover:border-violet-400 dark:border-violet-900 dark:text-violet-300',
  sky: 'border-sky-200 text-sky-700 hover:border-sky-400 dark:border-sky-900 dark:text-sky-300',
};

/** Tarjeta pequeña de la fila «Hoy». */
const TodayTile = ({ icon, label, value, valueText, detail, onClick }: {
  icon: ReactNode;
  label: string;
  value?: number;
  /** Texto en lugar del número (p. ej. «12 d»). */
  valueText?: string;
  detail?: string;
  onClick?: () => void;
}) => {
  const body = (
    <>
      <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
        <span aria-hidden>{icon}</span>
        {label}
      </span>
      {valueText !== undefined
        ? <span className="mt-1 block text-2xl font-black leading-none tabular-nums text-slate-900 dark:text-white">{valueText}</span>
        : <PulsingValue value={value} className="mt-1 text-2xl font-black leading-none tabular-nums text-slate-900 dark:text-white" />}
      {detail && <span className="mt-1 block truncate text-[11px] font-medium text-slate-500 dark:text-slate-400" title={detail}>{detail}</span>}
    </>
  );
  const className = 'min-w-0 rounded-2xl border border-slate-200 bg-white p-3 text-left shadow-sm dark:border-slate-700 dark:bg-slate-900';
  return onClick ? (
    <button type="button" onClick={onClick} className={`${className} transition hover:border-emerald-300 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500`}>{body}</button>
  ) : (
    <div className={className}>{body}</div>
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
  const className = `text-left p-2.5 sm:p-3 rounded-2xl border flex flex-col relative overflow-hidden group shadow-sm min-h-[84px] ${onClick ? 'cursor-pointer transition-all hover:scale-[1.03]' : 'cursor-default'} ${cardColors[color]}`;
  const content = (
    <>
    <div className="absolute -right-2 -top-2 opacity-20 group-hover:scale-110 transition-transform [&>svg]:w-12 [&>svg]:h-12">{icon}</div>
    <div className="relative z-10 h-full flex flex-col">
      <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider leading-tight">{title}</span>
      <PulsingValue
        value={value}
        className={`${emphasized ? 'text-2xl sm:text-3xl' : 'text-xl sm:text-2xl'} font-black ${color === 'slate' || color === 'amber' ? 'text-white' : 'text-slate-800 dark:text-slate-100'}`}
      />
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

