import React, { useState, useEffect, useRef } from 'react';
import { Calendar as BigCalendar, dateFnsLocalizer, Views } from 'react-big-calendar';
import { format, parse, startOfWeek, getDay } from 'date-fns';
import { uiLanguage } from '../i18n/locale';
import { es } from 'date-fns/locale/es';
import { enGB } from 'date-fns/locale/en-GB';
import 'react-big-calendar/lib/css/react-big-calendar.css';
import withDragAndDropRaw from 'react-big-calendar/lib/addons/dragAndDrop';
import 'react-big-calendar/lib/addons/dragAndDrop/styles.css';
import type { Event as BigCalendarEvent, View, ToolbarProps, EventProps } from 'react-big-calendar';
import type { DragFromOutsideItemArgs, EventInteractionArgs } from 'react-big-calendar/lib/addons/dragAndDrop';
import { useAuth } from '../context/AuthContext';
import { Calendar, LayoutList, CheckCircle2, X, GripVertical, CalendarClock, AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react';
import { getPlanningForecast } from '../api/maintenance';
import type { PlanningDay, PlanningForecast, ProjectedPreventive } from '../api/maintenance';
import { formatDayKey, localDayKey } from '../utils/dayKey';
import { tx } from '../i18n/exportText';
import { getWorkOrders, getWorkOrderById, updateWorkOrder, joinWorkOrder, deleteWorkOrder } from '../api/workOrders';
import type { WorkOrder, WorkOrderUpdatePayload } from '../api/workOrders';
import { WorkOrderDetailModal } from '../components/WorkOrderDetailModal';
import { DeleteWorkOrderDialog } from '../components/workorders/DeleteWorkOrderDialog';
import { useSocketRefresh } from '../hooks/useSocketRefresh';
import { formatDateTime } from '../utils/dateUtils';
import { resolveCalendarDropDate } from '../utils/calendarDropDate';
import { InfoTip } from '../components/common/InfoTip';
import { useIsMobile } from '../hooks/useIsMobile';
import { useLocation, useNavigate } from 'react-router-dom';

const withDragAndDrop = (withDragAndDropRaw as any).default || withDragAndDropRaw;
const DnDCalendar = withDragAndDrop(BigCalendar);

const locales = { 'es': es, 'en': enGB };
const localizer = dateFnsLocalizer({
  format,
  parse,
  startOfWeek,
  getDay,
  locales,
});

const HANDLE_ACTIVATE_PX = 6;

interface CustomEvent {
  title: string;
  start: Date;
  end: Date;
  allDay?: boolean;
  /** Orden real; falta en los preventivos estimados. */
  order?: WorkOrder;
  /** Preventivo futuro estimado de un plan (aún no existe la orden). */
  projected?: ProjectedPreventive;
}

const COVERAGE_TEXT: Record<string, string> = {
  none: 'Nadie tiene turno programado este día.',
  no_night: 'Nadie tiene turno de noche este día.',
  no_day: 'Nadie tiene turno de día este día.',
};

/** Texto de ayuda de la carga del día (horas de órdenes y preventivos contra horas de turno). */
function loadTitle(day: PlanningDay): string {
  const parts = [
    `Carga: ${day.load_hours} h (órdenes ${day.order_hours} h + preventivos estimados ${day.projected_hours} h)`,
    day.capacity_hours > 0
      ? `Turno: ${day.capacity_hours} h de ${day.technicians.length} persona(s)`
      : 'Sin horas de turno programadas',
  ];
  const unestimated = day.unestimated_orders + day.unestimated_projected;
  if (unestimated > 0) parts.push(`${unestimated} sin horas estimadas`);
  if (COVERAGE_TEXT[day.coverage]) parts.push(COVERAGE_TEXT[day.coverage]);
  if (day.holiday) parts.push(`Festivo: ${day.holiday}`);
  // El título se arma por partes: se traduce cada una (una frase unida ya no estaría en el diccionario).
  return parts.map(tx).join(' · ');
}

/** Punto de color de la carga del día (celular: no cabe el texto «3/54 h»). */
function loadDot(day: PlanningDay): string {
  if (day.load_pct === null) return day.load_hours > 0 ? 'bg-rose-500' : 'bg-slate-300 dark:bg-slate-600';
  if (day.load_pct > 100) return 'bg-rose-500';
  if (day.load_pct >= 80) return 'bg-amber-500';
  return 'bg-emerald-500';
}

const VIEW_LABELS: Array<[View, string]> = [
  [Views.MONTH, 'Mes'],
  [Views.WEEK, 'Semana'],
  [Views.DAY, 'Día'],
  [Views.AGENDA, 'Agenda'],
];

/** Barra del calendario compacta: ‹ Hoy › + mes, y las vistas como control segmentado. */
function CalendarToolbar({ label, view, onNavigate, onView }: ToolbarProps<BigCalendarEvent, object>) {
  const navBtn = 'inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800';
  return (
    <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-1.5">
        <button type="button" onClick={() => onNavigate('PREV')} className={navBtn} aria-label="Anterior" title="Anterior">
          <ChevronLeft size={18} />
        </button>
        <button type="button" onClick={() => onNavigate('TODAY')} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800">
          Hoy
        </button>
        <button type="button" onClick={() => onNavigate('NEXT')} className={navBtn} aria-label="Siguiente" title="Siguiente">
          <ChevronRight size={18} />
        </button>
        <span className="ml-2 truncate text-base font-bold capitalize text-slate-800 dark:text-slate-100 sm:text-lg">{label}</span>
      </div>
      <div className="grid grid-cols-4 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800 sm:flex">
        {VIEW_LABELS.map(([key, text]) => (
          <button
            key={key}
            type="button"
            onClick={() => onView(key)}
            aria-pressed={view === key}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
              view === key
                ? 'bg-white text-emerald-700 shadow-sm dark:bg-slate-900 dark:text-emerald-300'
                : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function loadTone(day: PlanningDay): string {
  if (day.load_pct === null) return day.load_hours > 0 ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300' : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400';
  if (day.load_pct > 100) return 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300';
  if (day.load_pct >= 80) return 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300';
  return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300';
}

interface PointerDragState {
  order: WorkOrder;
  startX: number;
  startY: number;
  activated: boolean;
  cancelled: boolean;
  pointerId: number;
  fromHandle: boolean;
}

function prefersTouchScheduling(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(pointer: coarse)').matches ||
    window.matchMedia('(hover: none)').matches ||
    (navigator.maxTouchPoints ?? 0) > 0
  );
}

export const CalendarPage = () => {
  const { user, hasPermission } = useAuth();
  const sessionUserId = user?.userId ?? null;
  const location = useLocation();
  const navigate = useNavigate();
  const canManageCalendar = hasPermission('MANAGE_CALENDAR');
  const isMobile = useIsMobile();
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [events, setEvents] = useState<CustomEvent[]>([]);
  const [forecast, setForecast] = useState<PlanningForecast | null>(null);
  const [showProjected, setShowProjected] = useState(true);
  const [showLoad, setShowLoad] = useState(true);
  const [projectedSelected, setProjectedSelected] = useState<ProjectedPreventive | null>(null);
  const [unscheduled, setUnscheduled] = useState<WorkOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [isUpdating, setIsUpdating] = useState(false);
  const [draggedOrder, setDraggedOrder] = useState<WorkOrder | null>(null);
  const [touchGhost, setTouchGhost] = useState<{ order: WorkOrder; x: number; y: number } | null>(null);
  const [useHtml5OutsideDrag, setUseHtml5OutsideDrag] = useState(true);
  const pointerDragRef = useRef<PointerDragState | null>(null);
  const suppressClickRef = useRef(false);
  const pointerUnbindRef = useRef<(() => void) | null>(null);
  const currentDateRef = useRef(new Date());
  const currentViewRef = useRef<View>(Views.MONTH);
  const processedScheduleIdRef = useRef<string | null>(null);

  const [currentView, setCurrentView] = useState<View>(Views.MONTH);
  const [currentDate, setCurrentDate] = useState(new Date());

  useEffect(() => {
    setUseHtml5OutsideDrag(!prefersTouchScheduling());
  }, []);

  useEffect(() => {
    currentDateRef.current = currentDate;
  }, [currentDate]);

  useEffect(() => {
    currentViewRef.current = currentView;
  }, [currentView]);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<WorkOrder | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WorkOrder | null>(null);

  const fetchOrders = async () => {
    try {
      const view = currentViewRef.current;
      const anchor = currentDateRef.current;
      // Ventana amplia alrededor de la vista visible (+1 mes).
      const from = new Date(anchor.getFullYear(), anchor.getMonth() - 1, 1);
      const to = new Date(anchor.getFullYear(), anchor.getMonth() + 2, 0, 23, 59, 59, 999);
      void view;
      const [data, plan] = await Promise.all([
        getWorkOrders({
          scheduledFrom: from.toISOString().slice(0, 10),
          scheduledTo: to.toISOString().slice(0, 10),
          includeUnscheduled: true,
        }),
        // Preventivos futuros y carga por día: si falla, el calendario sigue con las órdenes.
        getPlanningForecast(localDayKey(from), localDayKey(to)).catch(() => null),
      ]);
      setWorkOrders(data);
      setForecast(plan);

      const newEvents: CustomEvent[] = [];
      const newUnscheduled: WorkOrder[] = [];

      data.forEach(order => {
        if (order.scheduled_date && order.due_date) {
          newEvents.push({
            title: `#${order.folio} - ${order.title}`,
            start: new Date(order.scheduled_date),
            end: new Date(order.due_date),
            order: order
          });
        } else if (order.status === 'PENDIENTE') {
          newUnscheduled.push(order);
        }
      });

      const priorityWeights: Record<string, number> = {
        'URGENTE': 1,
        'ALTA': 2,
        'MEDIA': 3,
        'BAJA': 4
      };

      newUnscheduled.sort((a, b) => {
        const pA = priorityWeights[a.priority] || 99;
        const pB = priorityWeights[b.priority] || 99;

        if (pA !== pB) {
          return pA - pB;
        }
        return b.folio - a.folio;
      });

      setEvents(newEvents);
      setUnscheduled(newUnscheduled);
      setLoading(false);
    } catch (error) {
      console.error('Error fetching work orders:', error);
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOrders();
  }, [sessionUserId, currentDate, currentView]);

  useSocketRefresh('refresh_work_orders', () => { void fetchOrders(); });

  // Abrir modal de programación cuando se llega desde Dashboard con scheduleOrderId.
  useEffect(() => {
    const scheduleOrderId = (location.state as { scheduleOrderId?: string } | null)?.scheduleOrderId;
    if (!scheduleOrderId || loading) return;
    if (processedScheduleIdRef.current === scheduleOrderId) return;

    const open = (order: WorkOrder) => {
      processedScheduleIdRef.current = scheduleOrderId;
      setSelectedOrder(order);
      setIsModalOpen(true);
      navigate(location.pathname, { replace: true, state: {} });
    };

    const order = workOrders.find((wo) => wo.id === scheduleOrderId);
    if (order) {
      open(order);
      return;
    }

    void getWorkOrderById(scheduleOrderId)
      .then(open)
      .catch((err) => console.error('Error loading schedule order:', err));
  }, [location.state, location.pathname, workOrders, loading, navigate]);

  const handleEventClick = (event: CustomEvent) => {
    if (event.projected) {
      setProjectedSelected(event.projected);
      return;
    }
    if (!event.order) return;
    setSelectedOrder(event.order);
    setIsModalOpen(true);
  };

  const projectedEvents: CustomEvent[] = !showProjected || !forecast
    ? []
    : forecast.projected.map((item) => {
        const [y, m, d] = item.date.split('-').map(Number);
        return {
          title: `Estimado: ${item.plan_title}`,
          start: new Date(y, m - 1, d),
          end: new Date(y, m - 1, d, 23, 59),
          allDay: true,
          projected: item,
        };
      });
  const allEvents = [...events, ...projectedEvents];
  // Carga y cobertura solo de hoy en adelante: lo pasado ya no se planea.
  const planningByDay = new Map(
    (forecast?.days ?? []).filter((day) => !forecast || day.date >= forecast.today).map((day) => [day.date, day])
  );

  const WeekHeader = ({ date, label }: { date: Date; label: string }) => {
    const day = showLoad ? planningByDay.get(localDayKey(date)) : undefined;
    const showBadge = day && (day.capacity_hours > 0 || day.load_hours > 0);
    const gap = day && COVERAGE_TEXT[day.coverage];
    return (
      <span className="inline-flex items-center justify-center gap-1 whitespace-nowrap">
        <span>{label}</span>
        {(showBadge || gap) && (
          <span className="inline-flex items-center gap-0.5">
            {gap && <AlertTriangle size={11} className="text-rose-600" aria-label={COVERAGE_TEXT[day.coverage]} />}
            {showBadge && (
              <span className={`rounded px-1 text-[10px] font-semibold tabular-nums ${loadTone(day)}`} title={loadTitle(day)}>
                {`${day.load_hours}/${day.capacity_hours} h`}
              </span>
            )}
          </span>
        )}
      </span>
    );
  };

  // En celular la celda del mes es angosta: solo el folio (el detalle se ve al tocar).
  const MonthEventMobile = ({ event }: EventProps<BigCalendarEvent>) => {
    const e = event as CustomEvent;
    if (e.projected) return <span className="block truncate text-[9px]">PM</span>;
    return <span className="block truncate text-[10px] font-semibold">{e.order ? `#${e.order.folio}` : String(e.title ?? '')}</span>;
  };

  const MonthDateHeader = ({ date, label, onDrillDown }: { date: Date; label: string; onDrillDown: () => void }) => {
    const day = showLoad ? planningByDay.get(localDayKey(date)) : undefined;
    const showBadge = day && (day.capacity_hours > 0 || day.load_hours > 0);
    const gap = day && COVERAGE_TEXT[day.coverage];
    return (
      <div className="flex items-center justify-between gap-1 px-1">
        <span className="flex min-w-0 items-center gap-0.5">
          {gap && <AlertTriangle size={isMobile ? 10 : 12} className="shrink-0 text-rose-600" aria-label={COVERAGE_TEXT[day.coverage]} />}
          {showBadge && (isMobile ? (
            <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${loadDot(day)}`} title={loadTitle(day)} aria-label={loadTitle(day)} />
          ) : (
            <span className={`rounded px-1 text-[10px] font-semibold leading-4 tabular-nums ${loadTone(day)}`} title={loadTitle(day)}>
              {`${day.load_hours}/${day.capacity_hours} h`}
            </span>
          ))}
        </span>
        <button type="button" onClick={onDrillDown} className="rbc-button-link">{label}</button>
      </div>
    );
  };

  const handleSchedule = async (orderId: string, start: Date, end: Date | null) => {
    try {
      setIsUpdating(true);
      const scheduled_date = start.toISOString();
      const due_date = (end || new Date(start.getTime() + 60 * 60 * 1000)).toISOString();

      await updateWorkOrder(orderId, { scheduled_date, due_date });
      await fetchOrders();
    } catch (error) {
      console.error('Error scheduling order:', error);
    } finally {
      setIsUpdating(false);
    }
  };

  const handleUnschedule = async (orderId: string) => {
    try {
      setIsUpdating(true);
      await updateWorkOrder(orderId, { scheduled_date: null, due_date: null });
      await fetchOrders();
    } catch (error) {
      console.error('Error unscheduling order:', error);
    } finally {
      setIsUpdating(false);
    }
  };

  const handleUpdateWorkOrder = async (id: string, data: WorkOrderUpdatePayload) => {
    const result = await updateWorkOrder(id, data);
    await fetchOrders();
    return result;
  };

  const handleJoinWorkOrder = async (id: string) => {
    await joinWorkOrder(id);
    try {
      const updated = await getWorkOrderById(id);
      setSelectedOrder(updated);
      setIsDetailModalOpen(true);
    } catch {
      /* ignore */
    }
    await fetchOrders();
  };

  const handleDeleteWorkOrder = async (id: string) => {
    const target =
      workOrders.find((wo) => wo.id === id) ??
      unscheduled.find((wo) => wo.id === id) ??
      (selectedOrder?.id === id ? selectedOrder : null);
    if (!target) return;
    setDeleteTarget(target);
  };

  const handleConfirmDeleteWorkOrder = async (devPassword: string) => {
    if (!deleteTarget) return;
    await deleteWorkOrder(deleteTarget.id, devPassword);
    setDeleteTarget(null);
    setIsDetailModalOpen(false);
    setIsModalOpen(false);
    await fetchOrders();
  };

  const handlePendingHandlePointerDown = (e: React.PointerEvent, order: WorkOrder) => {
    if (!canManageCalendar || e.button !== 0) return;
    // Solo ruta touch/pen (en PC el HTML5 arrastra la tarjeta completa).
    if (e.pointerType === 'mouse' && useHtml5OutsideDrag) return;

    e.preventDefault();
    e.stopPropagation();
    pointerUnbindRef.current?.();

    const target = e.currentTarget as HTMLElement;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }

    const state: PointerDragState = {
      order,
      startX: e.clientX,
      startY: e.clientY,
      activated: false,
      cancelled: false,
      pointerId: e.pointerId,
      fromHandle: true,
    };
    pointerDragRef.current = state;

    const blockContextMenu = (ev: Event) => {
      ev.preventDefault();
    };
    document.addEventListener('contextmenu', blockContextMenu, true);

    const activateDrag = (x: number, y: number) => {
      if (state.cancelled || state.activated) return;
      state.activated = true;
      suppressClickRef.current = true;
      setDraggedOrder(state.order);
      setTouchGhost({ order: state.order, x, y });
      try {
        navigator.vibrate?.(12);
      } catch {
        /* ignore */
      }
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== state.pointerId || state.cancelled) return;

      if (!state.activated) {
        const dist = Math.hypot(ev.clientX - state.startX, ev.clientY - state.startY);
        if (dist < HANDLE_ACTIVATE_PX) return;
        activateDrag(ev.clientX, ev.clientY);
      }

      if (state.activated) {
        ev.preventDefault();
        setTouchGhost({ order: state.order, x: ev.clientX, y: ev.clientY });
      }
    };

    const finish = (ev: PointerEvent) => {
      if (ev.pointerId !== state.pointerId) return;

      document.removeEventListener('contextmenu', blockContextMenu, true);
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', finish);
      document.removeEventListener('pointercancel', finish);
      pointerUnbindRef.current = null;
      try {
        if (target.hasPointerCapture(ev.pointerId)) {
          target.releasePointerCapture(ev.pointerId);
        }
      } catch {
        /* ignore */
      }

      if (state.cancelled || !state.activated) {
        if (pointerDragRef.current === state) pointerDragRef.current = null;
        setTouchGhost(null);
        setDraggedOrder(null);
        return;
      }

      const { clientX, clientY } = ev;
      const dropped = state.order;
      pointerDragRef.current = null;
      setTouchGhost(null);
      setDraggedOrder(null);

      requestAnimationFrame(() => {
        const dropDate = resolveCalendarDropDate(
          clientX,
          clientY,
          currentDateRef.current,
          currentViewRef.current
        );
        if (dropDate) {
          void handleSchedule(dropped.id, dropDate, null);
        }
      });
    };

    document.addEventListener('pointermove', onMove, { passive: false });
    document.addEventListener('pointerup', finish);
    document.addEventListener('pointercancel', finish);
    pointerUnbindRef.current = () => {
      document.removeEventListener('contextmenu', blockContextMenu, true);
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', finish);
      document.removeEventListener('pointercancel', finish);
    };
  };

  useEffect(() => () => {
    pointerUnbindRef.current?.();
  }, []);

  return (
    <div className="h-full flex flex-col space-y-3 sm:space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 sm:gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <Calendar className="text-blue-600 dark:text-blue-400 shrink-0" size={24} />
            <span className="sm:hidden">Calendario</span>
            <span className="hidden sm:inline">Calendario de Mantenimiento</span>
          </h1>
          <p className="hidden sm:block text-slate-500 dark:text-slate-300 mt-1">Programa y visualiza las órdenes de trabajo.</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600 dark:text-slate-300">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={showProjected} onChange={(e) => setShowProjected(e.target.checked)} />
            <span className="inline-block h-3 w-3 rounded-sm border border-dashed border-green-600 bg-green-500/10" />
            Preventivos estimados
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={showLoad} onChange={(e) => setShowLoad(e.target.checked)} />
            <span className="sm:hidden">Carga del día</span>
            <span className="hidden sm:inline">Carga del día (h de trabajo / h de turno)</span>
          </label>
          <InfoTip
            text="Preventivos estimados: fechas en que los planes activos generarán su orden. Carga del día: horas estimadas de las órdenes programadas ese día más las de los preventivos estimados, contra las horas de turno de Horarios (verde < 80 %, ámbar 80–100 %, rojo > 100 %). El triángulo rojo marca días sin técnico."
            label="Ayuda: preventivos estimados y carga del día"
          />
        </div>
      </div>

      <div className="w-full md:h-[calc(100vh-160px)] bg-white dark:bg-slate-900 p-2.5 sm:p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col md:flex-row gap-4 md:gap-6">

        <div className={`${currentView === Views.AGENDA ? 'h-[70dvh]' : 'h-[560px]'} md:h-full md:flex-1 md:min-h-0 overflow-x-auto overflow-y-hidden`}>
          <div className="h-full min-w-[280px] md:min-w-0">
          {loading ? (
            <div className="h-full flex items-center justify-center">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
            </div>
          ) : (
            <DnDCalendar
              localizer={localizer}
              events={allEvents}
              startAccessor="start"
              endAccessor="end"
              defaultDate={new Date()}
              date={currentDate}
              onNavigate={(date: Date) => setCurrentDate(date)}
              view={currentView}
              onView={(view: View) => setCurrentView(view)}
              views={[Views.MONTH, Views.WEEK, Views.DAY, Views.AGENDA]}
              culture={uiLanguage()}
              style={{ height: '100%', minHeight: 420 }}
              messages={{
                next: "Sig",
                previous: "Ant",
                today: "Hoy",
                month: "Mes",
                week: "Semana",
                day: "Día",
                agenda: "Agenda",
                date: "Fecha",
                time: "Hora",
                event: "Evento"
              }}
              onSelectEvent={handleEventClick}
              className={`dark:text-slate-200 ${isUpdating ? 'opacity-50 pointer-events-none' : ''}`}
              eventPropGetter={(event: BigCalendarEvent) => {
                const e = event as CustomEvent;
                if (e?.projected) {
                  return {
                    style: {
                      backgroundColor: 'rgba(34, 197, 94, 0.12)',
                      border: '1px dashed #16a34a',
                      borderRadius: '6px',
                      color: '#166534',
                      padding: '1px 5px',
                      fontSize: '0.8em',
                      fontStyle: 'italic',
                    },
                  };
                }
                // Preview de arrastre desde fuera no trae order completo a veces; no tumbar la página.
                if (!e?.order) {
                  return {
                    style: {
                      backgroundColor: '#3b82f6',
                      borderRadius: '6px',
                      border: 'none',
                      color: 'white',
                      opacity: 0.85,
                    },
                  };
                }

                let bg = '#eab308';

                if (e.order.maintenance_type === 'PREVENTIVO') {
                  bg = '#22c55e';
                }

                if (e.order.priority === 'URGENTE') {
                  bg = '#ef4444';
                }

                return {
                  style: {
                    backgroundColor: bg,
                    borderRadius: '6px',
                    border: 'none',
                    color: 'white',
                    display: 'block',
                    padding: '2px 5px',
                    fontSize: '0.85em',
                    fontWeight: '500'
                  }
                };
              }}
              draggableAccessor={(event: BigCalendarEvent) => canManageCalendar && !(event as CustomEvent).projected}
              resizableAccessor={(event: BigCalendarEvent) => canManageCalendar && !(event as CustomEvent).projected}
              components={{
                toolbar: CalendarToolbar,
                month: { dateHeader: MonthDateHeader, ...(isMobile ? { event: MonthEventMobile } : {}) },
                week: { header: WeekHeader },
              }}
              dayPropGetter={(date: Date) => {
                const day = showLoad ? planningByDay.get(localDayKey(date)) : undefined;
                return day && COVERAGE_TEXT[day.coverage] ? { style: { backgroundColor: 'rgba(244, 63, 94, 0.07)' } } : {};
              }}
              dragFromOutsideItem={() =>
                draggedOrder
                  ? {
                      title: `#${draggedOrder.folio} - ${draggedOrder.title}`,
                      start: new Date(),
                      end: new Date(Date.now() + 60 * 60 * 1000),
                      order: draggedOrder,
                    }
                  : null
              }
              onEventDrop={({ event, start, end }: EventInteractionArgs<CustomEvent>) => {
                if (!canManageCalendar) return;
                const order = (event as CustomEvent).order;
                if (order) handleSchedule(order.id, new Date(start), new Date(end));
              }}
              onEventResize={({ event, start, end }: EventInteractionArgs<CustomEvent>) => {
                if (!canManageCalendar) return;
                const order = (event as CustomEvent).order;
                if (order) handleSchedule(order.id, new Date(start), new Date(end));
              }}
              onDropFromOutside={({ start, end }: DragFromOutsideItemArgs) => {
                if (!canManageCalendar) return;
                if (draggedOrder) {
                  handleSchedule(draggedOrder.id, new Date(start), end ? new Date(end) : null);
                  setDraggedOrder(null);
                }
              }}
            />
          )}
          </div>
        </div>

        {canManageCalendar && (
          <div className="w-full md:w-80 flex flex-col gap-4 max-h-80 md:max-h-none md:h-full shrink-0">
            <div className="bg-slate-50 dark:bg-slate-800 p-3 sm:p-4 rounded-lg border border-slate-200 dark:border-slate-700 h-full flex flex-col overflow-hidden">
              <h3 className="font-bold text-slate-800 dark:text-slate-200 mb-3 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2">
                  <LayoutList size={18} />
                  Pendientes
                  <InfoTip
                    text={
                      useHtml5OutsideDrag
                        ? 'Arrastra una orden con el ratón hacia un día o franja del calendario para programarla.'
                        : 'Desliza la lista con el dedo. Para agendar, arrastra desde el icono ≡ hacia el día del calendario. Toca el texto para abrir la orden.'
                    }
                    label="Ayuda: Pendientes del calendario"
                  />
                </div>
                <span className="bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 py-0.5 px-2 rounded-full text-xs">
                  {unscheduled.length}
                </span>
              </h3>
              {!useHtml5OutsideDrag && unscheduled.length > 0 && (
                <p className="mb-2 text-xs text-slate-500 dark:text-slate-400 shrink-0">
                  Desliza la lista · Arrastra desde ≡ hacia el calendario
                </p>
              )}

              <div className="flex-1 overflow-y-auto pr-2 -mr-2 overscroll-contain">
                {unscheduled.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400 flex items-center gap-2">
                    <CheckCircle2 size={16} className="text-emerald-500" />
                    Todo está programado.
                  </p>
                ) : (
                  <div className={`space-y-2 ${isUpdating ? 'opacity-50 pointer-events-none' : ''}`}>
                    {unscheduled.map(order => (
                      <div
                        key={order.id}
                        draggable={useHtml5OutsideDrag}
                        onDragStart={() => {
                          if (!useHtml5OutsideDrag) return;
                          setDraggedOrder(order);
                        }}
                        onDragEnd={() => setDraggedOrder(null)}
                        onContextMenu={(e) => {
                          if (!useHtml5OutsideDrag) e.preventDefault();
                        }}
                        className="flex items-stretch gap-1 bg-white dark:bg-slate-900 rounded shadow-sm border border-slate-200 dark:border-slate-700 text-sm hover:border-blue-400 transition-colors select-none [-webkit-touch-callout:none]"
                      >
                        {!useHtml5OutsideDrag && (
                          <button
                            type="button"
                            aria-label={`Arrastrar orden ${order.folio} al calendario`}
                            onPointerDown={(e) => handlePendingHandlePointerDown(e, order)}
                            onContextMenu={(e) => e.preventDefault()}
                            className="touch-none shrink-0 flex items-center justify-center px-2 text-slate-400 active:text-blue-500 cursor-grab active:cursor-grabbing"
                          >
                            <GripVertical size={20} />
                          </button>
                        )}
                        <div
                          className={`min-w-0 flex-1 px-3 py-2 ${useHtml5OutsideDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}`}
                          onClick={() => {
                            if (suppressClickRef.current) {
                              suppressClickRef.current = false;
                              return;
                            }
                            setSelectedOrder(order);
                            setIsModalOpen(true);
                          }}
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-800 dark:text-slate-200">#{order.folio}</span>
                            {order.priority === 'URGENTE' && (
                              <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold uppercase text-red-700 dark:bg-red-900/30 dark:text-red-400">Urgente</span>
                            )}
                          </div>
                          <div className="text-slate-600 dark:text-slate-400 line-clamp-2 mt-0.5 text-[13px] leading-snug">{order.title}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {touchGhost && (
        <div
          data-calendar-drop-ignore="true"
          className="pointer-events-none fixed z-[80] w-56 rounded-lg border border-blue-400 bg-white/95 p-3 text-sm shadow-xl dark:bg-slate-900/95"
          style={{
            left: touchGhost.x + 12,
            top: touchGhost.y + 12,
          }}
        >
          <div className="font-bold text-slate-800 dark:text-slate-200">#{touchGhost.order.folio}</div>
          <div className="mt-1 line-clamp-2 text-slate-600 dark:text-slate-400">{touchGhost.order.title}</div>
        </div>
      )}

      {projectedSelected && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4" onClick={() => setProjectedSelected(null)}>
          <div className="bg-white dark:bg-slate-900 rounded-xl max-w-md w-full p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-start mb-3 gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-green-700 dark:text-green-400">Preventivo estimado</p>
                <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">{projectedSelected.plan_title}</h2>
              </div>
              <button onClick={() => setProjectedSelected(null)} aria-label="Cerrar" className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
                <X size={22} />
              </button>
            </div>
            <div className="space-y-2 text-sm text-slate-600 dark:text-slate-300">
              {projectedSelected.asset_name && (
                <p>
                  <span className="font-medium text-slate-700 dark:text-slate-200">Equipo</span>
                  {': '}
                  {projectedSelected.asset_code ? `${projectedSelected.asset_code} · ${projectedSelected.asset_name}` : projectedSelected.asset_name}
                </p>
              )}
              <p>{`Fecha estimada: ${formatDayKey(projectedSelected.date, { weekday: true })}`}</p>
              <p>{`La orden se generará el ${formatDayKey(projectedSelected.generates_on, { weekday: true })}.`}</p>
              {projectedSelected.after_open_order && (
                <p className="rounded-lg bg-violet-50 px-2 py-1 text-xs text-violet-700 dark:bg-violet-950/40 dark:text-violet-300">
                  El plan cuenta desde el cierre: esta fecha supone que la orden abierta se cierra hoy.
                </p>
              )}
              <p>{projectedSelected.estimated_hours != null ? `Horas estimadas: ${projectedSelected.estimated_hours} h` : 'Sin horas estimadas'}</p>
              {projectedSelected.items.length > 0 && (
                <div>
                  <p className="font-medium text-slate-700 dark:text-slate-200">Repuestos del plan</p>
                  <ul className="mt-1 list-disc pl-5 text-xs">
                    {projectedSelected.items.map((item) => (
                      <li key={item.item_id}>{`${item.quantity}${item.uom ? ` ${item.uom}` : ''} · ${item.code ? `${item.code} ` : ''}${item.name}`}</li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-xs text-slate-500 dark:text-slate-400">Es una estimación: la orden todavía no existe y no se puede mover desde el calendario.</p>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setProjectedSelected(null)} className="px-4 py-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg">Cerrar</button>
              <button
                onClick={() => { setProjectedSelected(null); navigate('/maintenance-plans'); }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white hover:bg-blue-700"
              >
                <CalendarClock size={16} /> Ver planes
              </button>
            </div>
          </div>
        </div>
      )}

      {isModalOpen && selectedOrder && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl max-w-md w-full p-6 shadow-2xl">
            <div className="flex justify-between items-start mb-4">
              <h2
                className="text-xl font-bold text-blue-600 dark:text-blue-400 cursor-pointer hover:underline"
                onClick={() => setIsDetailModalOpen(true)}
              >
                Orden #{selectedOrder.folio}
              </h2>
              <button onClick={() => setIsModalOpen(false)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
                <X size={24} />
              </button>
            </div>
            <p className="text-slate-600 dark:text-slate-300 mb-6">{selectedOrder.title}</p>
            <div className="space-y-3 mb-6">
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Estado:</span>
                <span className="font-medium dark:text-white">{selectedOrder.status}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Prioridad:</span>
                <span className="font-medium dark:text-white">{selectedOrder.priority}</span>
              </div>
            </div>

            {canManageCalendar && (
              <div className="bg-slate-50 dark:bg-slate-800 p-4 rounded-lg mb-6 border border-slate-200 dark:border-slate-700">
                <h3 className="font-semibold text-slate-800 dark:text-slate-200 mb-2">Programación</h3>
                {selectedOrder.scheduled_date ? (
                  <div>
                    <p className="text-sm text-slate-600 dark:text-slate-400 mb-3">
                      Agendado del {formatDateTime(selectedOrder.scheduled_date)} al {formatDateTime(selectedOrder.due_date!)}
                    </p>
                    <button
                      onClick={() => {
                        handleUnschedule(selectedOrder.id);
                        setIsModalOpen(false);
                      }}
                      disabled={isUpdating}
                      className="px-3 py-1.5 bg-red-100 text-red-600 hover:bg-red-200 dark:bg-red-900/30 dark:hover:bg-red-900/50 rounded-lg text-sm font-medium transition-colors"
                    >
                      Desagendar
                    </button>
                  </div>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const formData = new FormData(e.currentTarget);
                      const start = new Date(formData.get('start_date') as string);
                      const end = new Date(formData.get('end_date') as string);
                      handleSchedule(selectedOrder.id, start, end);
                      setIsModalOpen(false);
                    }}
                    className="space-y-3"
                  >
                    <div className="flex flex-col gap-1 text-sm">
                      <label className="text-slate-500 dark:text-slate-400 font-medium">Inicio</label>
                      <input type="datetime-local" name="start_date" required className="px-2 py-1.5 border border-slate-300 rounded-md dark:bg-slate-900 dark:border-slate-700 dark:text-white focus:ring-2 focus:ring-emerald-500" />
                    </div>
                    <div className="flex flex-col gap-1 text-sm">
                      <label className="text-slate-500 dark:text-slate-400 font-medium">Fin</label>
                      <input type="datetime-local" name="end_date" required className="px-2 py-1.5 border border-slate-300 rounded-md dark:bg-slate-900 dark:border-slate-700 dark:text-white focus:ring-2 focus:ring-emerald-500" />
                    </div>
                    <button type="submit" disabled={isUpdating} className="w-full py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition-colors text-sm font-medium disabled:opacity-50">
                      Agendar Manualmente
                    </button>
                  </form>
                )}
              </div>
            )}

            <div className="flex justify-end gap-3">
              <button onClick={() => setIsModalOpen(false)} className="px-4 py-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg">
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {isDetailModalOpen && selectedOrder && (
        <WorkOrderDetailModal
          workOrder={selectedOrder}
          isOpen={isDetailModalOpen}
          onClose={() => setIsDetailModalOpen(false)}
          onUpdate={handleUpdateWorkOrder}
          onDelete={handleDeleteWorkOrder}
          onJoin={handleJoinWorkOrder}
        />
      )}

      <DeleteWorkOrderDialog
        workOrder={deleteTarget}
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDeleteWorkOrder}
      />
    </div>
  );
};
