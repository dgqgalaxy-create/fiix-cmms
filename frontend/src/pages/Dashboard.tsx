import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import Select from 'react-select';
import { getZones, type Zone } from '../api/zones';
import { useAuth } from '../context/AuthContext';
import { Plus, RefreshCw, Search, Download, XCircle, Users, SlidersHorizontal, ChevronDown, X } from 'lucide-react';
import { WorkOrdersTable } from '../components/WorkOrdersTable';
import { CreateWorkOrderModal, type WorkOrderPrefill } from '../components/CreateWorkOrderModal';
import { getWorkOrderTasks } from '../api/woTasks';
import { WorkOrderDetailModal } from '../components/WorkOrderDetailModal';
import { markWorkOrderSeen } from '../api/workOrders';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { WorkOrderTabs, type WorkOrderTab } from '../components/workOrders/WorkOrderTabs';
import { BulkAssignModal } from '../components/BulkAssignModal';
import { DeleteWorkOrderDialog } from '../components/workorders/DeleteWorkOrderDialog';
import { getWorkOrders, getWorkOrdersPage, getWorkOrderById, getUniqueRequesters, getWorkOrdersSummary, createWorkOrder, updateWorkOrder, deleteWorkOrder, joinWorkOrder, getMineOpenCount } from '../api/workOrders';
import { MINE_LIST_PARAMS } from '../utils/offlineWarmup';
import type { WorkOrder, WorkOrderListParams, WorkOrderCreatePayload, WorkOrderUpdatePayload } from '../api/workOrders';
import { getWorkOrderCategories, type WorkOrderCategory } from '../api/categories';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { formatWorkOrderFolio } from '../utils/folio';
import { useSocketRefresh } from '../hooks/useSocketRefresh';
import { downloadWorkbook, excelDateStamp } from '../utils/excelExport';
import { formatDate, formatDateTime } from '../utils/dateUtils';
import { dateFilterRange, workOrdersCsv, workOrdersExcelRows, type ExportFormatters } from '../utils/workOrderListExport';
import { configuredLabels } from '../api/fieldConfig';
import { customFieldParams, withCustomFieldColumns, type CustomFieldFilterValue } from '../api/customFields';
import { CustomFieldFilter } from '../components/common/CustomFieldFilter';
import { PageLoadError, PageLoadingState } from '../components/PageLoadState';
import { isLikelyServerUnreachable } from '../utils/network';
import { PeriodRangeFilter } from '../components/common/PeriodRangeFilter';
import { firstDayOfMonthYmd, todayYmd } from '../utils/dateRange';
import { useIsMobile } from '../hooks/useIsMobile';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { notify } from '../utils/feedback';
import { asApiError } from '../utils/apiError';
import { useBranding } from '../context/BrandingContext';
import { useModuleEnabled } from '../hooks/useFeatures';

const TONE_BLUE =
  'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-200';
const TONE_AMBER =
  'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200';
const TONE_PURPLE =
  'border-purple-200 bg-purple-50 text-purple-800 dark:border-purple-900/60 dark:bg-purple-950/30 dark:text-purple-200';
const TONE_RED =
  'border-red-200 bg-red-50 text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200';
const TONE_GREEN =
  'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200';

const EXPORT_FORMATTERS: ExportFormatters = {
  folio: formatWorkOrderFolio,
  date: (iso) => formatDate(iso),
  dateTime: (iso) => formatDateTime(iso),
};

export const Dashboard = () => {
  const { companyName, logoSrc } = useBranding();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, hasPermission } = useAuth();
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [createPrefill, setCreatePrefill] = useState<WorkOrderPrefill | null>(null);
  const [isBulkAssignOpen, setIsBulkAssignOpen] = useState(false);
  const [selectedWorkOrder, setSelectedWorkOrder] = useState<WorkOrder | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WorkOrder | null>(null);
  const [detailInitialFocus, setDetailInitialFocus] = useState<'assign' | undefined>(undefined);
  
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const listAbortRef = useRef<AbortController | null>(null);
  
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string | null>(null);
  
  const [activeTab, setActiveTab] = useState<WorkOrderTab>(
    hasPermission('VIEW_ALL_WORK_ORDERS') ? 'ACTIVAS' : 'MIS_ORDENES'
  );
  /** Contador de la pestaña «Mis Órdenes» (abiertas asignadas a mí). 0 = sin numerito. */
  const [mineCount, setMineCount] = useState(0);

  const [dateFilter, setDateFilter] = useState<string>('ALL');
  const [customStartDate, setCustomStartDate] = useState(firstDayOfMonthYmd);
  const [customEndDate, setCustomEndDate] = useState(todayYmd);
  const [priorityFilter, setPriorityFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [customFieldFilter, setCustomFieldFilter] = useState<CustomFieldFilterValue>(null);
  const [orderCategories, setOrderCategories] = useState<WorkOrderCategory[]>([]);
  const [assetFilter, setAssetFilter] = useState<string>('ALL');
  const [requesterFilter, setRequesterFilter] = useState<string>('ALL');
  const [zoneIds, setZoneIds] = useState<string[]>([]);
  const [zones, setZones] = useState<Zone[]>([]);
  const [zonesError, setZonesError] = useState(false);
  const [requesterOptions, setRequesterOptions] = useState<string[]>([]);
  const [unassignedFilter, setUnassignedFilter] = useState(false);
  const [slaFilter, setSlaFilter] = useState<string | null>(null);

  const [sortOrder, setSortOrder] = useState<'NEWEST' | 'OLDEST' | 'PRIORITY'>('NEWEST');
  const [historyPage, setHistoryPage] = useState(1);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyTotalPages, setHistoryTotalPages] = useState(1);
  const [printAllFiltered, setPrintAllFiltered] = useState(false);
  const [exportList, setExportList] = useState<WorkOrder[] | null>(null);
  const [statusSummary, setStatusSummary] = useState<Record<string, number>>({});
  const [overdueFilter, setOverdueFilter] = useState(false);
  const isMobile = useIsMobile();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!exportOpen) return;
    const close = (event: PointerEvent) => {
      if (!exportMenuRef.current?.contains(event.target as Node)) setExportOpen(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [exportOpen]);
  // Igual que la descarga para trabajar sin señal (offlineWarmup): misma petición, misma copia.
  const HISTORY_PER_PAGE = MINE_LIST_PARAMS.limit;

  const dateFilterToRange = () =>
    dateFilterRange(dateFilter, { start: customStartDate, end: customEndDate }, new Date());

  useEffect(() => {
    getWorkOrderCategories()
      .then((rows) => setOrderCategories(rows.filter((row) => row.is_active)))
      .catch(() => undefined);
  }, []);

  const clearListFilters = () => {
    setDateFilter('ALL');
    setCustomStartDate(firstDayOfMonthYmd());
    setCustomEndDate(todayYmd());
    setPriorityFilter('ALL');
    setCategoryFilter('ALL');
    setCustomFieldFilter(null);
    setAssetFilter('ALL');
    setRequesterFilter('ALL');
    setZoneIds([]);
    setSearchTerm('');
    setStatusFilter(null);
    setUnassignedFilter(false);
    setSlaFilter(null);
    setOverdueFilter(false);
    setSortOrder('NEWEST');
  };

  /** Navega desde las tarjetas del mini-resumen por estado. */
  const applyStatusCard = (
    kind: 'PENDIENTE' | 'EN_PROCESO' | 'EN_ESPERA' | 'VENCIDAS' | 'CERRADAS'
  ) => {
    const next = new URLSearchParams(searchParams);
    clearListFilters();
    if (kind === 'CERRADAS') {
      setActiveTab('HISTORIAL');
      next.set('tab', 'history');
      next.delete('status');
      next.delete('overdue');
    } else {
      setActiveTab('ACTIVAS');
      next.set('tab', 'all');
      next.delete('overdue');
      if (kind === 'VENCIDAS') {
        setOverdueFilter(true);
        next.set('overdue', '1');
        next.delete('status');
      } else {
        setStatusFilter(kind);
        next.set('status', kind);
      }
    }
    next.delete('q');
    next.delete('priority');
    next.delete('unassigned');
    next.delete('sla');
    setSearchParams(next, { replace: true });
  };

  const buildListParams = (opts?: { page?: number; limit?: number }): WorkOrderListParams => {
    const range = activeTab === 'MIS_ORDENES' ? {} : dateFilterToRange();
    // «Todos (incluyendo finalizados y anulados)»: sin tab activo ni estado →
    // el backend devuelve órdenes de cualquier estado.
    const allStatuses = activeTab === 'ACTIVAS' && statusFilter === 'ALL_STATUSES';
    return {
      tab:
        activeTab === 'HISTORIAL'
          ? 'history'
          : activeTab === 'MIS_ORDENES'
            ? 'mine'
            : allStatuses
              ? undefined
              : 'active',
      status:
        activeTab === 'MIS_ORDENES'
          ? undefined
          : statusFilter === 'ALL_STATUSES'
            ? undefined
            : statusFilter || undefined,
      priority:
        activeTab === 'MIS_ORDENES' || priorityFilter === 'ALL' ? undefined : priorityFilter,
      categoryId:
        categoryFilter === 'ALL' ? undefined : categoryFilter,
      ...(activeTab === 'MIS_ORDENES' ? {} : customFieldParams(customFieldFilter)),
      unassigned: activeTab === 'MIS_ORDENES' ? undefined : unassignedFilter || undefined,
      overdue:
        activeTab === 'MIS_ORDENES' ? undefined : overdueFilter || undefined,
      q: activeTab === 'MIS_ORDENES' ? undefined : searchTerm.trim() || undefined,
      requester:
        activeTab === 'MIS_ORDENES' || requesterFilter === 'ALL' ? undefined : requesterFilter,
      zoneIds: activeTab === 'MIS_ORDENES' ? undefined : zoneIds.join(',') || undefined,
      ...range,
      sort:
        activeTab === 'MIS_ORDENES'
          ? 'newest'
          : sortOrder === 'NEWEST'
            ? 'newest'
            : sortOrder === 'OLDEST'
              ? 'oldest'
              : 'priority',
      ...(opts?.page != null || opts?.limit != null
        ? { page: opts.page ?? 1, limit: opts.limit ?? HISTORY_PER_PAGE }
        : {}),
    };
  };

  useEffect(() => {
    const status = searchParams.get('status');
    const tab = searchParams.get('tab');
    const priority = searchParams.get('priority');
    const unassigned = searchParams.get('unassigned');
    const sla = searchParams.get('sla');
    const overdue = searchParams.get('overdue');
    const q = searchParams.get('q');
    if (q != null) {
      setSearchTerm(q);
    }

    if (overdue === '1' || overdue === 'true') {
      setOverdueFilter(true);
    } else if (overdue === '0' || overdue === 'false') {
      setOverdueFilter(false);
    }

    if (priority === 'URGENTE' || priority === 'NORMAL' || priority === 'BAJO') {
      setPriorityFilter(priority);
    } else if (!priority) {
      // keep local unless clearing via URL without priority — only reset when param absent and was set from URL
    }

    setUnassignedFilter(unassigned === '1' || unassigned === 'true');
    if (sla === 'RISK' || sla === 'BREACHED') {
      setSlaFilter(sla);
    } else {
      setSlaFilter(null);
    }

    if (tab === 'mine' || tab === 'MIS_ORDENES') {
      setActiveTab('MIS_ORDENES');
      setStatusFilter(null);
      return;
    }
    if (tab === 'history' || tab === 'HISTORIAL') {
      setActiveTab('HISTORIAL');
      if (status === 'FINALIZADO' || status === 'ANULADO') setStatusFilter(status);
      else setStatusFilter(null);
      return;
    }
    if (tab === 'all' || tab === 'ACTIVAS') {
      setActiveTab(hasPermission('VIEW_ALL_WORK_ORDERS') ? 'ACTIVAS' : 'MIS_ORDENES');
      if (
        status === 'PENDIENTE' ||
        status === 'EN_PROCESO' ||
        status === 'EN_ESPERA' ||
        status === 'ALL_STATUSES'
      ) {
        setStatusFilter(status);
      } else if (status === 'FINALIZADO' || status === 'ANULADO') {
        // Pedir un estado cerrado desde Vista General: mostrar en Cerradas.
        setStatusFilter(status);
        setActiveTab('HISTORIAL');
      } else {
        setStatusFilter(null);
      }
      return;
    }

    // Deep-links de sala de control: ver activas
    if (priority || unassigned === '1' || sla === 'RISK' || sla === 'BREACHED') {
      setActiveTab(hasPermission('VIEW_ALL_WORK_ORDERS') ? 'ACTIVAS' : 'MIS_ORDENES');
    }

    if (status) {
      setStatusFilter(status);
      if (status === 'FINALIZADO' || status === 'ANULADO') {
        setActiveTab('HISTORIAL');
      } else {
        setActiveTab(hasPermission('VIEW_ALL_WORK_ORDERS') ? 'ACTIVAS' : 'MIS_ORDENES');
      }
    } else {
      // Quitar filtro de estado de la URL sin forzar el tab (p. ej. al cerrar detalle con Atrás)
      setStatusFilter(null);
    }

    if (priority === 'URGENTE' || priority === 'NORMAL' || priority === 'BAJO') {
      setPriorityFilter(priority);
    } else if (!priority) {
      // Si no viene priority en URL, no pisar el selector manual salvo deep-link limpio
      if (!status && !tab && !unassigned && !sla) {
        /* leave priorityFilter as user set */
      } else if (!priority) {
        // deep-link sin priority: no forzar ALL si el usuario cambió el select; solo al entrar con unassigned/sla
        if (unassigned === '1' || sla === 'RISK' || sla === 'BREACHED') {
          setPriorityFilter('ALL');
        }
      }
    }
  }, [searchParams, hasPermission]);

  // Sincronizar detalle con URL (?wo=id o ?folio=NNNN) para que el botón Atrás del teléfono cierre el modal
  /** Cambiar de pestaña: limpia filtros y deja en la URL solo la pestaña (enlace compartible). */
  const selectTab = (tab: WorkOrderTab) => {
    setActiveTab(tab);
    clearListFilters();
    const next = new URLSearchParams(searchParams);
    next.set('tab', tab === 'ACTIVAS' ? 'all' : tab === 'MIS_ORDENES' ? 'mine' : 'history');
    for (const key of ['status', 'q', 'priority', 'unassigned', 'sla']) next.delete(key);
    setSearchParams(next, { replace: true });
  };

  const clearDeepLinkParams = () => {
    if (!searchParams.get('wo') && !searchParams.get('folio')) return;
    const next = new URLSearchParams(searchParams);
    next.delete('wo');
    next.delete('folio');
    setSearchParams(next, { replace: true });
  };

  /** Apaga el aviso de «cambios sin revisar» al abrir el detalle. */
  const markSeen = (workOrderId: string) => {
    // Solo cambia la lista si esa orden tenía el aviso (evita re-renders en loop).
    setWorkOrders((prev) => {
      const target = prev.find((item) => item.id === workOrderId);
      if (!target || target.has_updates === false) return prev;
      return prev.map((item) => (item.id === workOrderId ? { ...item, has_updates: false } : item));
    });
    void markWorkOrderSeen(workOrderId).catch(() => { /* silencioso */ });
  };

  // «Duplicar orden» (?dup=id): abre «Nueva orden» con los datos y pasos de la original.
  const dupId = searchParams.get('dup');
  useEffect(() => {
    if (!dupId) return;
    let cancelled = false;
    Promise.all([getWorkOrderById(dupId), getWorkOrderTasks(dupId).catch(() => [])])
      .then(([source, tasks]) => {
        if (cancelled) return;
        setCreatePrefill({
          title: source.title,
          description: source.description ?? '',
          requesterName: source.requester_name || undefined,
          sourceLabel: `Copia de ${formatWorkOrderFolio(source.folio)}: revisa los datos y crea la orden nueva.`,
          zoneId: source.zone_id || source.zone?.id,
          assetId: source.asset_id || source.asset?.id,
          priority: source.priority,
          maintenanceType: source.maintenance_type,
          categoryId: source.category_id || undefined,
          productionGroup: source.production_group,
          estimatedHours: source.estimated_hours ?? null,
          assignedTechnicianIds: (source.assigned_technicians ?? []).map((tech) => tech.id),
          tasks: tasks.map((task) => task.text),
        });
        setIsCreateModalOpen(true);
      })
      .catch(() => {
        if (!cancelled) notify('No se pudo copiar la orden.', 'error');
      })
      .finally(() => {
        if (cancelled) return;
        const next = new URLSearchParams(window.location.search);
        next.delete('dup');
        setSearchParams(next, { replace: true });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dupId]);

  useEffect(() => {
    const woId = searchParams.get('wo');
    const folioParam = searchParams.get('folio');

    if (!woId && !folioParam) {
      setSelectedWorkOrder(null);
      setDetailInitialFocus(undefined);
      return;
    }

    const openFromDeepLink = async () => {
      let found: WorkOrder | undefined;

      if (woId) {
        found = workOrders.find(w => w.id === woId);
        if (!found) {
          try {
            found = await getWorkOrderById(woId);
          } catch (error) {
            console.error('No se pudo abrir la orden desde la notificación', error);
            return;
          }
        }
      } else if (folioParam) {
        const folioNum = parseInt(folioParam, 10);
        found = workOrders.find(w => w.folio === folioNum);
        if (!found && workOrders.length === 0) return; // esperar carga
      }

      if (!found) return;
      setSelectedWorkOrder(found);
      markSeen(found.id);
    };

    openFromDeepLink();
  }, [searchParams, workOrders]);

  /** Abre el detalle empujando ?wo= al historial (Atrás cierra el modal, no sale del módulo). */
  const openWorkOrderDetail = (wo: WorkOrder, options?: { initialFocus?: 'assign' }) => {
    setDetailInitialFocus(options?.initialFocus);
    setSelectedWorkOrder(wo);
    markSeen(wo.id);
    const next = new URLSearchParams(searchParams);
    const alreadyOpen = Boolean(searchParams.get('wo') || searchParams.get('folio'));
    next.set('wo', wo.id);
    next.delete('folio');
    setSearchParams(next, { replace: alreadyOpen });
  };

  const handleCloseDetail = () => {
    setSelectedWorkOrder(null);
    setDetailInitialFocus(undefined);
    clearDeepLinkParams();
  };

  const canQuickActions =
    user?.role === 'ADMINISTRADOR' || user?.role === 'GESTIONADOR';
  const calendarOn = useModuleEnabled('calendar');
  const canQuickSchedule = canQuickActions && hasPermission('MANAGE_CALENDAR') && calendarOn;

  const handleAssignClick = (wo: WorkOrder) => {
    openWorkOrderDetail(wo, { initialFocus: 'assign' });
  };

  const handleScheduleClick = (wo: WorkOrder) => {
    navigate('/calendar', { state: { scheduleOrderId: wo.id } });
  };


  const applyClientOnlyFilters = (list: WorkOrder[]) => {
    let out = list;
    if (assetFilter !== 'ALL') {
      out = out.filter((wo) => wo.asset?.name === assetFilter);
    }
    if (slaFilter === 'RISK' || slaFilter === 'BREACHED') {
      out = out.filter((wo) => wo.sla?.overall === slaFilter);
    }
    return out;
  };

  const handleExportCSV = async () => {
    try {
      const list = applyClientOnlyFilters(await getWorkOrders(buildListParams()));
      const csvContent = workOrdersCsv(list, EXPORT_FORMATTERS, await configuredLabels('WORK_ORDER'));
      const blob = new Blob([new Uint8Array([0xEF, 0xBB, 0xBF]), csvContent], {
        type: 'text/csv;charset=utf-8;',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `ordenes_trabajo_${excelDateStamp()}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      console.error(err);
      notify('No se pudo exportar el CSV.');
    }
  };

  const handleExportExcel = async () => {
    try {
      const list = applyClientOnlyFilters(await getWorkOrders(buildListParams()));
      const base = workOrdersExcelRows(list, EXPORT_FORMATTERS, await configuredLabels('WORK_ORDER'));
      // Columnas de campos personalizados al final (M-8).
      const rows = await withCustomFieldColumns('WORK_ORDER', list, base);
      downloadWorkbook(`ordenes_${excelDateStamp()}.xlsx`, [{ name: 'Ordenes', rows }]);
    } catch (err) {
      console.error(err);
      notify('No se pudo exportar el Excel.');
    }
  };

  const handleExportPDF = async () => {
    try {
      const list = applyClientOnlyFilters(await getWorkOrders(buildListParams()));
      setExportList(list);
      setPrintAllFiltered(true);
      const finish = () => {
        setPrintAllFiltered(false);
        setExportList(null);
      };
      const onAfterPrint = () => {
        finish();
        window.removeEventListener('afterprint', onAfterPrint);
      };
      window.addEventListener('afterprint', onAfterPrint);
      window.setTimeout(finish, 60_000);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          window.print();
        });
      });
    } catch (err) {
      console.error(err);
      notify('No se pudo preparar el PDF.');
    }
  };

  const fetchWorkOrders = async (backgroundFetch: boolean = false) => {
    listAbortRef.current?.abort();
    const ac = new AbortController();
    listAbortRef.current = ac;
    try {
      if (!backgroundFetch) {
        setIsLoading(true);
        setLoadError(false);
      }
      const page = await getWorkOrdersPage(
        buildListParams({ page: historyPage, limit: HISTORY_PER_PAGE }),
        ac.signal
      );
      if (ac.signal.aborted) return;
      setWorkOrders(page.data);
      setHistoryTotal(page.total);
      setHistoryTotalPages(page.totalPages);
      setSelectedWorkOrder((prev) => {
        if (!prev) return null;
        return page.data.find((w) => w.id === prev.id) || prev;
      });
      setLoadError(false);
      // Mini-resumen por estado (conteos globales, sin depender del paginado).
      getWorkOrdersSummary()
        .then(setStatusSummary)
        .catch(() => undefined);
    } catch (caught) {
      const error = asApiError(caught);
      if (error?.name === 'CanceledError' || error?.code === 'ERR_CANCELED') return;
      console.error('Error fetching work orders', error);
      if (!backgroundFetch) {
        setLoadError(isLikelyServerUnreachable(error));
      }
    } finally {
      if (!backgroundFetch && !ac.signal.aborted) setIsLoading(false);
    }
  };

  useEffect(() => {
    void getZones().then(setZones).catch(() => setZonesError(true));
  }, []);

  useEffect(() => {
    void getUniqueRequesters()
      .then((names) => setRequesterOptions(names.filter(Boolean).sort((a, b) => a.localeCompare(b))))
      .catch(() => setRequesterOptions([]));
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void fetchWorkOrders();
    }, searchTerm ? 300 : 0);
    return () => {
      window.clearTimeout(t);
      listAbortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetch when server-side filters change
  }, [
    activeTab,
    historyPage,
    statusFilter,
    priorityFilter,
    categoryFilter,
    customFieldFilter,
    unassignedFilter,
    requesterFilter,
    zoneIds,
    searchTerm,
    dateFilter,
    customStartDate,
    customEndDate,
    sortOrder,
    overdueFilter,
  ]);

  useSocketRefresh('refresh_work_orders', () => fetchWorkOrders(true));

  // Numerito de «Mis Órdenes»: órdenes abiertas asignadas a mí (mismo criterio que la pestaña).
  const refreshMineCount = useCallback(async () => {
    if (!user?.id) {
      setMineCount(0);
      return;
    }
    try {
      setMineCount(await getMineOpenCount());
    } catch {
      /* silencioso: el numerito no debe romper la página */
    }
  }, [user?.id]);

  useEffect(() => {
    void refreshMineCount();
  }, [refreshMineCount, activeTab]);

  useSocketRefresh(['refresh_work_orders', 'work_order_updated'], () => {
    void refreshMineCount();
  });

  const handleCreateWorkOrder = async (data: WorkOrderCreatePayload) => {
    await createWorkOrder(data);
    await fetchWorkOrders();
  };

  const handleUpdateWorkOrder = async (id: string, data: WorkOrderUpdatePayload) => {
    const result = await updateWorkOrder(id, data);
    try {
      await fetchWorkOrders();
    } catch {
      // Sin conexión el listado no se puede refrescar; el cambio quedó encolado.
    }
    return result;
  };

  const handleJoinWorkOrder = async (id: string) => {
    await joinWorkOrder(id);
    try {
      const updated = await getWorkOrderById(id);
      setSelectedWorkOrder(updated);
    } catch {
      /* keep open with previous data until list refresh */
    }
    await fetchWorkOrders();
  };

  const handleDeleteWorkOrder = async (id: string) => {
    const target =
      workOrders.find((wo) => wo.id === id) ??
      (selectedWorkOrder?.id === id ? selectedWorkOrder : null);
    if (!target) return;
    setDeleteTarget(target);
  };

  const handleConfirmDeleteWorkOrder = async (devPassword: string) => {
    if (!deleteTarget) return;
    await deleteWorkOrder(deleteTarget.id, devPassword);
    setDeleteTarget(null);
    handleCloseDetail();
    await fetchWorkOrders();
  };

  const handleDeleteFromTable = (wo: WorkOrder) => {
    setDeleteTarget(wo);
  };

  const canCreate = hasPermission('CREATE_WORK_ORDERS');
  const canBulkAssign = hasPermission('EDIT_WORK_ORDERS') && user?.role !== 'TECNICO';
  const canDeleteWO = hasPermission('DELETE_WORK_ORDERS');

  const getFilteredWorkOrders = () => applyClientOnlyFilters(workOrders);

  const filteredList = getFilteredWorkOrders();

  useEffect(() => {
    setHistoryPage(1);
  }, [
    activeTab,
    searchTerm,
    statusFilter,
    dateFilter,
    customStartDate,
    customEndDate,
    priorityFilter,
    categoryFilter,
    customFieldFilter,
    assetFilter,
    requesterFilter,
    zoneIds,
    unassignedFilter,
    slaFilter,
    sortOrder,
  ]);

  const displayList = useMemo(() => {
    if (printAllFiltered && exportList) return exportList;
    if (printAllFiltered) return filteredList;
    // Historial ya viene paginado del servidor
    return filteredList;
  }, [printAllFiltered, exportList, filteredList]);

  const uniqueAssets = Array.from(
    new Set(workOrders.map((wo) => wo.asset?.name).filter(Boolean))
  ) as string[];


  const secondaryFilterCount =
    (dateFilter !== 'ALL' ? 1 : 0) +
    (assetFilter !== 'ALL' ? 1 : 0) +
    (requesterFilter !== 'ALL' ? 1 : 0) +
    (categoryFilter !== 'ALL' ? 1 : 0) +
    (customFieldFilter !== null ? 1 : 0) +
    (sortOrder !== 'NEWEST' ? 1 : 0);
  const activeFilterCount =
    secondaryFilterCount + (statusFilter !== null ? 1 : 0) + (priorityFilter !== 'ALL' ? 1 : 0) + (zoneIds.length > 0 ? 1 : 0);
  const hasActiveFilters =
    zoneIds.length > 0 || dateFilter !== 'ALL' || priorityFilter !== 'ALL' || categoryFilter !== 'ALL' || customFieldFilter !== null ||
    assetFilter !== 'ALL' || requesterFilter !== 'ALL' || searchTerm !== '' || statusFilter !== null || unassignedFilter || slaFilter;

  // Controles de filtro: se muestran en la barra (escritorio) o en el panel inferior (celular).
  const dateFilterEl = (
    <SearchableSelect
      value={dateFilter}
      onChange={(next) => {
        setDateFilter(next);
        if (next === 'CUSTOM') {
          if (!customStartDate) setCustomStartDate(firstDayOfMonthYmd());
          if (!customEndDate) setCustomEndDate(todayYmd());
        }
      }}
      options={[
        { value: 'ALL', label: 'Cualquier fecha' },
        { value: 'TODAY', label: 'Hoy' },
        { value: 'THIS_WEEK', label: 'Esta Semana' },
        { value: 'LAST_WEEK', label: 'Semana Pasada' },
        { value: 'THIS_MONTH', label: 'Este Mes' },
        { value: 'LAST_MONTH', label: 'Mes Pasado' },
        { value: 'CUSTOM', label: 'Periodo (inicio — fin)' },
      ]}
      placeholder="Buscar…"
      inputClassName="px-3 py-2 pr-8 bg-white border border-slate-200 rounded-lg text-sm text-slate-600 focus:outline-none focus:border-emerald-500 shadow-sm"
    />
  );

  const periodFilterEl = (
    dateFilter === 'CUSTOM' && (
      <PeriodRangeFilter
        startDate={customStartDate}
        endDate={customEndDate}
        onStartChange={setCustomStartDate}
        onEndChange={setCustomEndDate}
        size="sm"
      />
    )
  );

  const priorityFilterEl = (
    <SearchableSelect
      value={priorityFilter}
      onChange={setPriorityFilter}
      options={[
        { value: 'ALL', label: 'Todas las prioridades' },
        { value: 'URGENTE', label: 'Urgente' },
        { value: 'NORMAL', label: 'Normal' },
        { value: 'BAJO', label: 'Bajo' },
      ]}
      placeholder="Buscar…"
      inputClassName="px-3 py-2 pr-8 bg-white border border-slate-200 rounded-lg text-sm text-slate-600 focus:outline-none focus:border-emerald-500 shadow-sm"
    />
  );

  const zonesFilterEl = (
    <div className="min-w-[230px] max-w-full text-sm">
      <Select
        isMulti
        isClearable
        closeMenuOnSelect={false}
        aria-label="Filtrar por zonas"
        placeholder={zonesError ? 'No se pudieron cargar las zonas' : 'Todas las zonas'}
        noOptionsMessage={() => 'Sin zonas disponibles'}
        options={zones.map((zone) => ({ value: zone.id, label: zone.name }))}
        value={zones.filter((zone) => zoneIds.includes(zone.id)).map((zone) => ({ value: zone.id, label: zone.name }))}
        onChange={(selected) => setZoneIds(selected.map((zone) => zone.value))}
        menuPortalTarget={document.body}
        menuPosition="fixed"
        unstyled
        classNames={{
          control: () => 'min-h-10 px-3 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-600 dark:text-slate-200 shadow-sm',
          valueContainer: () => 'gap-1',
          multiValue: () => 'bg-emerald-100 dark:bg-emerald-950 rounded px-1 text-emerald-800 dark:text-emerald-200',
          multiValueRemove: () => 'ml-1 hover:text-red-600',
          menu: () => 'mt-1 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg',
          option: ({ isFocused }) => `px-3 py-2 cursor-pointer ${isFocused ? 'bg-emerald-50 dark:bg-slate-800' : ''}`,
          clearIndicator: () => 'px-1 cursor-pointer',
          dropdownIndicator: () => 'pl-1',
        }}
        styles={{ menuPortal: (base) => ({ ...base, zIndex: 200 }) }}
      />
    </div>
  );

  const assetFilterEl = (
    <SearchableSelect
      value={assetFilter}
      onChange={setAssetFilter}
      options={[
        { value: 'ALL', label: 'Todos los equipos' },
        ...uniqueAssets.map((asset) => ({ value: asset, label: asset })),
      ]}
      placeholder="Buscar…"
      className="max-w-[200px]"
      inputClassName="px-3 py-2 pr-8 bg-white border border-slate-200 rounded-lg text-sm text-slate-600 focus:outline-none focus:border-emerald-500 shadow-sm max-w-[200px]"
    />
  );

  const requesterFilterEl = (
    <SearchableSelect
      value={requesterFilter}
      onChange={setRequesterFilter}
      options={[
        { value: 'ALL', label: 'Todos los solicitantes' },
        ...requesterOptions.map((name) => ({ value: name, label: name })),
      ]}
      placeholder="Buscar…"
      title="Filtrar por solicitante"
      className="max-w-[220px]"
      inputClassName="px-3 py-2 pr-8 bg-white border border-slate-200 rounded-lg text-sm text-slate-600 focus:outline-none focus:border-emerald-500 shadow-sm max-w-[220px]"
    />
  );

  const sortFilterEl = (
    <SearchableSelect
      value={sortOrder}
      onChange={(v) => setSortOrder(v as typeof sortOrder)}
      options={[
        { value: 'NEWEST', label: 'Más recientes primero' },
        { value: 'OLDEST', label: 'Más antiguos primero' },
        { value: 'PRIORITY', label: 'Por prioridad (Urgentes)' },
      ]}
      placeholder="Buscar…"
      inputClassName="px-3 py-2 pr-8 bg-white border border-slate-200 rounded-lg text-sm text-slate-600 focus:outline-none focus:border-emerald-500 shadow-sm"
    />
  );

  const statusFilterEl = (
    <SearchableSelect
      value={statusFilter || 'ALL'}
      onChange={(next) => {
        const value = next === 'ALL' ? null : next;
        setStatusFilter(value);
        const params = new URLSearchParams(searchParams);
        if (value) {
          params.set('status', value);
        } else {
          params.delete('status');
        }
        setSearchParams(params, { replace: true });
      }}
      options={
        activeTab === 'HISTORIAL'
          ? [
              { value: 'ALL', label: 'Todos (finalizadas y anuladas)' },
              { value: 'FINALIZADO', label: 'Finalizado' },
              { value: 'ANULADO', label: 'Anulado' },
            ]
          : [
              { value: 'ALL', label: 'Todos (pendiente, proceso, espera)' },
              { value: 'ALL_STATUSES', label: 'Todos (incluyendo finalizados y anulados)' },
              { value: 'PENDIENTE', label: 'Pendiente' },
              { value: 'EN_PROCESO', label: 'En proceso' },
              { value: 'EN_ESPERA', label: 'En espera' },
              { value: 'FINALIZADO', label: 'Finalizado' },
              { value: 'ANULADO', label: 'Anulado' },
            ]
      }
      placeholder="Buscar…"
      title="Filtrar por estado"
      inputClassName="px-3 py-2 pr-8 bg-white border border-slate-200 rounded-lg text-sm text-slate-600 focus:outline-none focus:border-emerald-500 shadow-sm min-w-[17.5rem]"
    />
  );

  const categoryFilterEl = (
    <SearchableSelect
      value={categoryFilter}
      onChange={setCategoryFilter}
      options={[
        { value: 'ALL', label: 'Todas las categorías' },
        ...orderCategories.map((category) => ({ value: category.id, label: category.name })),
      ]}
      placeholder="Buscar…"
      title="Filtrar por categoría de orden"
      inputClassName="px-3 py-2 pr-8 bg-white border border-slate-200 rounded-lg text-sm text-slate-600 focus:outline-none focus:border-emerald-500 shadow-sm max-w-[220px]"
    />
  );

  const customFieldFilterEl = (
    <CustomFieldFilter entity="WORK_ORDER" value={customFieldFilter} onChange={setCustomFieldFilter} />
  );

  const clearAllFilters = () => {
    clearListFilters();
    const next = new URLSearchParams(searchParams);
    next.delete('status');
    next.delete('q');
    next.delete('priority');
    next.delete('unassigned');
    next.delete('sla');
    setSearchParams(next, { replace: true });
  };

  return (
    <>
      {/* Encabezado exclusivo para impresión (compacto: no restar filas al listado) */}
      <div className="hidden print:flex justify-between items-baseline border-b border-slate-800 pb-0.5 mb-1">
        <div className="flex items-baseline gap-2">
          {logoSrc && <img src={logoSrc} alt="" className="h-4 max-w-[5rem] self-center object-contain" />}
          <h1 className="text-xs font-bold text-slate-900 tracking-tight">Órdenes de Trabajo</h1>
          <p className="text-[9px] text-slate-500">{companyName ? `${companyName} · ` : ''}Manvik</p>
        </div>
        <p className="text-[9px] text-slate-600">
          {formatDate(new Date())} · {(exportList?.length ?? historyTotal)} OT
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 mb-4 print:hidden">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-800 dark:text-slate-100 tracking-tight">Órdenes de Trabajo</h1>
          <p className="hidden sm:block text-sm text-slate-500 dark:text-slate-300 mt-0.5">Gestiona y haz seguimiento del mantenimiento.</p>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button onClick={() => navigate('/daily-report')} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-emerald-700 dark:border-slate-700 dark:bg-slate-900 dark:text-emerald-400">Informes</button>
          <button
            onClick={() => fetchWorkOrders()}
            className="p-2.5 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl transition-colors shadow-sm"
            title="Actualizar"
            aria-label="Actualizar"
          >
            <RefreshCw size={18} className={isLoading ? 'animate-spin' : ''} />
          </button>

          {canCreate && (
            <button
              onClick={() => setIsCreateModalOpen(true)}
              className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded-xl shadow-sm shadow-emerald-700/20 transition-colors"
            >
              <Plus size={18} />
              Nueva Orden
            </button>
          )}
        </div>
      </div>

      {hasPermission('VIEW_ALL_WORK_ORDERS') && (
        <div className="-mx-1 mb-4 flex gap-2 overflow-x-auto px-1 pb-1 print:hidden sm:grid sm:grid-cols-5 sm:overflow-visible sm:pb-0">
          {(
            [
              { key: 'PENDIENTE', label: 'Pendientes', tone: TONE_BLUE },
              { key: 'EN_PROCESO', label: 'En Proceso', tone: TONE_AMBER },
              { key: 'EN_ESPERA', label: 'En Espera', tone: TONE_PURPLE },
              { key: 'VENCIDAS', label: 'Vencidas', tone: TONE_RED },
              { key: 'CERRADAS', label: 'Cerradas', tone: TONE_GREEN },
            ] as const
          ).map((card) => {
            const count =
              card.key === 'CERRADAS'
                ? (statusSummary.FINALIZADO || 0) + (statusSummary.ANULADO || 0)
                : statusSummary[card.key] || 0;
            const isActive =
              card.key === 'VENCIDAS'
                ? overdueFilter
                : card.key === 'CERRADAS'
                  ? activeTab === 'HISTORIAL'
                  : activeTab === 'ACTIVAS' && statusFilter === card.key;
            return (
              <button
                key={card.key}
                type="button"
                onClick={() => applyStatusCard(card.key)}
                aria-pressed={isActive}
                title={
                  card.key === 'VENCIDAS'
                    ? 'Órdenes abiertas cuyo límite ya venció'
                    : undefined
                }
                className={`flex shrink-0 items-center gap-2 rounded-xl border px-3 py-2 text-left transition-all ${card.tone} ${
                  isActive
                    ? 'ring-2 ring-offset-1 ring-slate-400/60 dark:ring-slate-500/60'
                    : 'hover:shadow-md'
                }`}
              >
                <span className="text-xl font-black leading-none tabular-nums">{count}</span>
                <span className="text-[11px] font-bold uppercase leading-tight tracking-wide opacity-80">
                  {card.label}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {isLoading && workOrders.length === 0 ? (
        <PageLoadingState label="Cargando órdenes de trabajo..." />
      ) : loadError && workOrders.length === 0 ? (
        <PageLoadError onRetry={() => void fetchWorkOrders()} />
      ) : (
        <div ref={tableContainerRef}>
          <div className="flex flex-col lg:flex-row lg:items-center gap-2 mb-3 print:hidden">
            <WorkOrderTabs
              activeTab={activeTab}
              onSelect={selectTab}
              mineCount={mineCount}
              showAll={hasPermission('VIEW_ALL_WORK_ORDERS')}
            />

            {activeTab !== 'MIS_ORDENES' && (
              <div className="flex flex-1 items-center gap-2 min-w-0">
                <div className="relative flex-1 min-w-0">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                  <input
                    type="text"
                    placeholder="Buscar equipo, folio, zona…"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="w-full pl-10 pr-3 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-sm focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 shadow-sm"
                  />
                </div>
                {isMobile && (
                  <button
                    type="button"
                    onClick={() => setFiltersOpen(true)}
                    className="relative flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    aria-label="Filtros"
                  >
                    <SlidersHorizontal size={16} />
                    <span className="hidden min-[430px]:inline">Filtros</span>
                    {activeFilterCount > 0 && (
                      <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-600 px-1 text-[10px] font-black text-white">
                        {activeFilterCount}
                      </span>
                    )}
                  </button>
                )}
                {canBulkAssign && activeTab === 'ACTIVAS' && (
                  <button
                    type="button"
                    onClick={() => setIsBulkAssignOpen(true)}
                    title="Asignar varias órdenes a la vez"
                    aria-label="Asignar…"
                    className="flex min-h-11 items-center justify-center gap-2 px-3 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl hover:border-emerald-300 hover:text-emerald-700 transition-colors shadow-sm text-sm font-medium"
                  >
                    <Users size={16} />
                    <span className="hidden sm:inline">Asignar…</span>
                  </button>
                )}
                <div className="relative" ref={exportMenuRef}>
                  <button
                    type="button"
                    onClick={() => setExportOpen((open) => !open)}
                    aria-expanded={exportOpen}
                    aria-haspopup="menu"
                    aria-label="Exportar"
                    className="flex min-h-11 items-center justify-center gap-2 px-3 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-600 dark:text-slate-200 hover:text-emerald-600 hover:border-emerald-200 transition-colors shadow-sm text-sm font-medium"
                  >
                    <Download size={16} />
                    <span className="hidden sm:inline">Exportar</span>
                    <ChevronDown size={14} className="hidden sm:inline" />
                  </button>
                  {exportOpen && (
                    <div role="menu" className="absolute right-0 z-40 mt-1 w-52 rounded-xl border border-slate-200 bg-white p-1 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                      {([
                        ['Excel (.xlsx)', handleExportExcel],
                        ['CSV', handleExportCSV],
                        ['PDF', handleExportPDF],
                      ] as const).map(([label, run]) => (
                        <button
                          key={label}
                          type="button"
                          role="menuitem"
                          onClick={() => { setExportOpen(false); void run(); }}
                          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-700 hover:bg-emerald-50 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          <Download size={14} className="text-slate-400" />
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {activeTab === 'MIS_ORDENES' ? (
            <div className="min-w-0">
              <WorkOrdersTable 
                workOrders={displayList} 
                onRowClick={openWorkOrderDetail}
                onAssignClick={canQuickActions ? handleAssignClick : undefined}
                onScheduleClick={canQuickSchedule ? handleScheduleClick : undefined}
                onDelete={canDeleteWO ? handleDeleteFromTable : undefined}
              />
              {historyTotal > HISTORY_PER_PAGE && (
                <div className="flex items-center justify-between bg-white dark:bg-slate-900 px-4 py-3 sm:px-6 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm mt-4 print:hidden">
                  <div className="flex flex-1 justify-between sm:hidden">
                    <button
                      type="button"
                      onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                      disabled={historyPage <= 1}
                      className="relative inline-flex items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Anterior
                    </button>
                    <button
                      type="button"
                      onClick={() => setHistoryPage((p) => Math.min(historyTotalPages, p + 1))}
                      disabled={historyPage >= historyTotalPages}
                      className="relative ml-3 inline-flex items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Siguiente
                    </button>
                  </div>
                  <div className="hidden sm:flex sm:flex-1 sm:items-center sm:justify-between">
                    <p className="text-sm text-slate-700 dark:text-slate-300">
                      Mostrando{' '}
                      <span className="font-medium">
                        {historyTotal === 0 ? 0 : (historyPage - 1) * HISTORY_PER_PAGE + 1}
                      </span>{' '}
                      a{' '}
                      <span className="font-medium">
                        {Math.min(historyPage * HISTORY_PER_PAGE, historyTotal)}
                      </span>{' '}
                      de <span className="font-medium">{historyTotal}</span>
                    </p>
                    <nav className="isolate inline-flex -space-x-px rounded-xl shadow-sm" aria-label="Pagination">
                      <button
                        type="button"
                        onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                        disabled={historyPage <= 1}
                        className="relative inline-flex items-center rounded-l-xl px-2 py-2 text-slate-400 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 disabled:opacity-50"
                      >
                        <span className="sr-only">Anterior</span>
                        <svg className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                          <path fillRule="evenodd" d="M12.79 5.23a.75.75 0 01-.02 1.06L8.832 10l3.938 3.71a.75.75 0 11-1.04 1.08l-4.5-4.25a.75.75 0 010-1.08l4.5-4.25a.75.75 0 011.06.02z" clipRule="evenodd" />
                        </svg>
                      </button>
                      <span className="relative inline-flex items-center px-4 py-2 text-sm font-semibold text-slate-900 ring-1 ring-inset ring-slate-300">
                        {historyPage} / {historyTotalPages}
                      </span>
                      <button
                        type="button"
                        onClick={() => setHistoryPage((p) => Math.min(historyTotalPages, p + 1))}
                        disabled={historyPage >= historyTotalPages}
                        className="relative inline-flex items-center rounded-r-xl px-2 py-2 text-slate-400 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 disabled:opacity-50"
                      >
                        <span className="sr-only">Siguiente</span>
                        <svg className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                          <path fillRule="evenodd" d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z" clipRule="evenodd" />
                        </svg>
                      </button>
                    </nav>
                  </div>
                </div>
              )}
            </div>
          ) : (
          <div className="print:m-0">
            {!isMobile && (
              <div className="mb-3 flex flex-wrap items-center gap-2 print:hidden">
                {statusFilterEl}
                {priorityFilterEl}
                {zonesFilterEl}
                <button
                  type="button"
                  onClick={() => setFiltersOpen((open) => !open)}
                  aria-expanded={filtersOpen}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium shadow-sm transition-colors ${
                    filtersOpen || secondaryFilterCount > 0
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                  }`}
                >
                  <SlidersHorizontal size={15} />
                  Más filtros
                  {secondaryFilterCount > 0 && (
                    <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-600 px-1 text-[10px] font-black text-white">
                      {secondaryFilterCount}
                    </span>
                  )}
                  <ChevronDown size={14} className={`transition-transform ${filtersOpen ? 'rotate-180' : ''}`} />
                </button>
                <div className="ml-auto flex items-center gap-3 text-sm">
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="inline-flex items-center gap-1 font-medium text-rose-600 hover:text-rose-700"
                    >
                      <XCircle size={15} />
                      Limpiar filtros
                    </button>
                  )}
                  <span className="text-slate-500 dark:text-slate-400" aria-live="polite">
                    <span className="font-bold text-slate-800 dark:text-slate-100">{historyTotal}</span>{' '}
                    {historyTotal === 1 ? 'orden' : 'órdenes'}
                  </span>
                </div>
              </div>
            )}
            {!isMobile && filtersOpen && (
              <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white/90 p-2.5 shadow-sm dark:border-slate-700 dark:bg-slate-900/90 print:hidden">
                {dateFilterEl}
                {periodFilterEl}
                {assetFilterEl}
                {requesterFilterEl}
                {categoryFilterEl}
                {customFieldFilterEl}
                {sortFilterEl}
              </div>
            )}
            {isMobile && (
              <div className="mb-2 flex items-center justify-between text-sm print:hidden">
                <span className="text-slate-500 dark:text-slate-400" aria-live="polite">
                  <span className="font-bold text-slate-800 dark:text-slate-100">{historyTotal}</span>{' '}
                  {historyTotal === 1 ? 'orden' : 'órdenes'}
                </span>
                {hasActiveFilters && (
                  <button type="button" onClick={clearAllFilters} className="inline-flex items-center gap-1 font-medium text-rose-600">
                    <XCircle size={15} />
                    Limpiar filtros
                  </button>
                )}
              </div>
            )}
            {isMobile && filtersOpen && (
              <div className="fixed inset-0 z-[70] flex items-end bg-slate-950/50 print:hidden" onClick={() => setFiltersOpen(false)}>
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label="Filtros"
                  onClick={(event) => event.stopPropagation()}
                  className="max-h-[85vh] w-full overflow-y-auto rounded-t-2xl bg-white p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl dark:bg-slate-900"
                >
                  <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-700" />
                  <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-base font-bold text-slate-800 dark:text-slate-100">Filtros</h2>
                    <button type="button" onClick={() => setFiltersOpen(false)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Cerrar">
                      <X size={18} />
                    </button>
                  </div>
                  <div className="flex flex-col gap-2.5 [&>*]:w-full [&>*]:max-w-none [&_input]:w-full [&_input]:max-w-none">
                    {statusFilterEl}
                    {priorityFilterEl}
                    {zonesFilterEl}
                    {dateFilterEl}
                    {periodFilterEl}
                    {assetFilterEl}
                    {requesterFilterEl}
                    {categoryFilterEl}
                    {customFieldFilterEl}
                    {sortFilterEl}
                  </div>
                  <div className="mt-4 flex gap-2">
                    {hasActiveFilters && (
                      <button type="button" onClick={clearAllFilters} className="flex-1 rounded-xl border border-rose-200 px-3 py-2.5 text-sm font-semibold text-rose-600">
                        Limpiar
                      </button>
                    )}
                    <button type="button" onClick={() => setFiltersOpen(false)} className="flex-[2] rounded-xl bg-emerald-600 px-3 py-2.5 text-sm font-semibold text-white">
                      Ver resultados
                    </button>
                  </div>
                </div>
              </div>
            )}

            <WorkOrdersTable 
              workOrders={displayList} 
              onRowClick={openWorkOrderDetail}
              onAssignClick={canQuickActions ? handleAssignClick : undefined}
              onScheduleClick={canQuickSchedule ? handleScheduleClick : undefined}
              onDelete={canDeleteWO ? (wo) => handleDeleteWorkOrder(wo.id) : undefined}
            />

            {historyTotal > HISTORY_PER_PAGE && (
              <div className="flex items-center justify-between bg-white dark:bg-slate-900 px-4 py-3 sm:px-6 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm mt-4 print:hidden">
                <div className="flex flex-1 justify-between sm:hidden">
                  <button
                    type="button"
                    onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                    disabled={historyPage <= 1}
                    className="relative inline-flex items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Anterior
                  </button>
                  <button
                    type="button"
                    onClick={() => setHistoryPage((p) => Math.min(historyTotalPages, p + 1))}
                    disabled={historyPage >= historyTotalPages}
                    className="relative ml-3 inline-flex items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Siguiente
                  </button>
                </div>
                <div className="hidden sm:flex sm:flex-1 sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm text-slate-700 dark:text-slate-300">
                      Mostrando{' '}
                      <span className="font-medium">
                        {(Math.min(historyPage, historyTotalPages) - 1) * HISTORY_PER_PAGE + 1}
                      </span>{' '}
                      a{' '}
                      <span className="font-medium">
                        {Math.min(Math.min(historyPage, historyTotalPages) * HISTORY_PER_PAGE, historyTotal)}
                      </span>{' '}
                      de <span className="font-medium">{historyTotal}</span> resultados
                    </p>
                  </div>
                  <div>
                    <nav className="isolate inline-flex -space-x-px rounded-xl shadow-sm" aria-label="Paginación órdenes">
                      <button
                        type="button"
                        onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                        disabled={historyPage <= 1}
                        className="relative inline-flex items-center rounded-l-xl px-2 py-2 text-slate-400 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 focus:z-20 focus:outline-offset-0 disabled:opacity-50"
                      >
                        <span className="sr-only">Anterior</span>
                        <svg className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                          <path fillRule="evenodd" d="M12.79 5.23a.75.75 0 01-.02 1.06L8.832 10l3.938 3.71a.75.75 0 11-1.04 1.08l-4.5-4.25a.75.75 0 010-1.08l4.5-4.25a.75.75 0 011.06.02z" clipRule="evenodd" />
                        </svg>
                      </button>
                      {[...Array(historyTotalPages)].map((_, i) => {
                        const page = Math.min(historyPage, historyTotalPages);
                        if (
                          i === 0 ||
                          i === historyTotalPages - 1 ||
                          (i >= page - 2 && i <= page)
                        ) {
                          return (
                            <button
                              key={i + 1}
                              type="button"
                              onClick={() => setHistoryPage(i + 1)}
                              className={`relative inline-flex items-center px-4 py-2 text-sm font-semibold focus:z-20 focus:outline-offset-0 ${
                                page === i + 1
                                  ? 'z-10 bg-emerald-600 text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600'
                                  : 'text-slate-900 ring-1 ring-inset ring-slate-300 hover:bg-slate-50'
                              }`}
                            >
                              {i + 1}
                            </button>
                          );
                        }
                        if (
                          (i === 1 && page > 3) ||
                          (i === historyTotalPages - 2 && page < historyTotalPages - 2)
                        ) {
                          return (
                            <span
                              key={`ellipsis-${i}`}
                              className="relative inline-flex items-center px-4 py-2 text-sm font-semibold text-slate-700 ring-1 ring-inset ring-slate-300"
                            >
                              ...
                            </span>
                          );
                        }
                        return null;
                      })}
                      <button
                        type="button"
                        onClick={() => setHistoryPage((p) => Math.min(historyTotalPages, p + 1))}
                        disabled={historyPage >= historyTotalPages}
                        className="relative inline-flex items-center rounded-r-xl px-2 py-2 text-slate-400 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 focus:z-20 focus:outline-offset-0 disabled:opacity-50"
                      >
                        <span className="sr-only">Siguiente</span>
                        <svg className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                          <path fillRule="evenodd" d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z" clipRule="evenodd" />
                        </svg>
                      </button>
                    </nav>
                  </div>
                </div>
              </div>
            )}
          </div>
          )}
        </div>
      )}

      <CreateWorkOrderModal 
        isOpen={isCreateModalOpen} 
        prefill={createPrefill}
        onClose={() => {
          setIsCreateModalOpen(false);
          setCreatePrefill(null);
        }} 
        onSubmit={handleCreateWorkOrder} 
      />

      <BulkAssignModal
        isOpen={isBulkAssignOpen}
        onClose={() => setIsBulkAssignOpen(false)}
        candidates={filteredList}
        onDone={() => { void fetchWorkOrders(); }}
      />

      {selectedWorkOrder && (
        <ErrorBoundary>
          <WorkOrderDetailModal
            workOrder={selectedWorkOrder}
            isOpen={!!selectedWorkOrder}
            onClose={handleCloseDetail}
            onUpdate={handleUpdateWorkOrder}
            onDelete={handleDeleteWorkOrder}
            onJoin={handleJoinWorkOrder}
            workOrderList={filteredList}
            onNavigateWorkOrder={openWorkOrderDetail}
            initialFocus={detailInitialFocus}
          />
        </ErrorBoundary>
      )}

      <DeleteWorkOrderDialog
        workOrder={deleteTarget}
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDeleteWorkOrder}
      />
    </>
  );
};
