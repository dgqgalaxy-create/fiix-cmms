import { useState, useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ShoppingCart, Plus, Search, Calendar, PackageOpen, ChevronRight, Filter, ExternalLink, ChevronUp, ChevronDown, Eye, CheckCircle2, Ban, AlarmClock, Wrench } from 'lucide-react';
import { getPurchaseOrdersPage, updatePurchaseOrderStatus, isPurchaseLate, type PurchaseOrder } from '../api/purchaseOrders';
import { CreatePOModal } from '../components/CreatePOModal';
import { PODetailModal } from '../components/PODetailModal';
import { useSocketRefresh } from '../hooks/useSocketRefresh';
import { formatDate, formatDateOnly } from '../utils/dateUtils';
import { formatCurrency } from '../utils/currency';
import { poTaxBreakdown } from '../utils/poTax';
import { useAuth } from '../context/AuthContext';
import { ContextMenu } from '../components/common/ContextMenu';
import { notify, confirmAction } from '../utils/feedback';
import { asApiError } from '../utils/apiError';
import { getPurchaseLink, type PurchaseLink } from '../api/settings';

const ORDERS_PER_PAGE = 20;
const LATE_FILTER = 'ATRASADAS';

const woFolio = (folio: number) => `FOL-${folio.toString().padStart(4, '0')}`;

/** Chip «Atrasada»: compra aprobada/enviada cuya fecha esperada ya pasó. */
const LateBadge = ({ order, compact = false }: { order: PurchaseOrder; compact?: boolean }) => {
  if (!isPurchaseLate(order) || !order.expected_date) return null;
  const pad = compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]';
  return (
    <span
      title={`Debió llegar el ${formatDateOnly(order.expected_date)}`}
      className={`${pad} inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 font-bold text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300`}
    >
      <AlarmClock size={compact ? 11 : 12} />
      ATRASADA
    </span>
  );
};

/** Chip con la orden de trabajo que espera la compra. */
const WorkOrderChip = ({ order }: { order: PurchaseOrder }) => {
  if (!order.work_order) return null;
  return (
    <Link
      to={`/dashboard?wo=${order.work_order.id}`}
      onClick={(e) => e.stopPropagation()}
      title={`Orden de trabajo que espera esta compra: ${order.work_order.title}`}
      className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[10px] font-bold text-teal-700 hover:bg-teal-100 dark:border-teal-900 dark:bg-teal-950/40 dark:text-teal-300"
    >
      <Wrench size={11} />
      {woFolio(order.work_order.folio)}
    </Link>
  );
};

export const PurchaseOrdersPage = () => {
  const { hasPermission } = useAuth();
  const canManagePurchases = hasPermission('MANAGE_PURCHASES');
  const [searchParams, setSearchParams] = useSearchParams();
  const urlLate = searchParams.get('late') === '1';
  const urlNewForWo = searchParams.get('new') === '1' ? searchParams.get('wo') || '' : null;
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const urlQ = searchParams.get('q') || '';
  const [searchTerm, setSearchTerm] = useState(urlQ);
  const [debouncedQ, setDebouncedQ] = useState(urlQ);
  const [seenUrlQ, setSeenUrlQ] = useState(urlQ);
  if (urlQ !== seenUrlQ) {
    // Abrir desde la orden de trabajo (?q=PO-0001) con la página ya abierta.
    setSeenUrlQ(urlQ);
    if (urlQ) {
      setSearchTerm(urlQ);
      setDebouncedQ(urlQ);
    }
  }
  const [filterStatus, setFilterStatus] = useState<string>(() => (urlLate ? LATE_FILTER : 'TODOS'));
  const [seenUrlLate, setSeenUrlLate] = useState(urlLate);
  if (urlLate !== seenUrlLate) {
    // Llegar desde el aviso o el chip de Inicio (?late=1) con la página ya abierta.
    setSeenUrlLate(urlLate);
    if (urlLate) setFilterStatus(LATE_FILTER);
  }
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(() => urlNewForWo !== null && canManagePurchases);
  const [createForWo, setCreateForWo] = useState<string | null>(urlNewForWo);
  const [seenUrlNew, setSeenUrlNew] = useState(urlNewForWo);
  if (urlNewForWo !== seenUrlNew) {
    // «Solicitar compra» desde una orden de trabajo (?new=1&wo=…).
    setSeenUrlNew(urlNewForWo);
    if (urlNewForWo !== null && canManagePurchases) {
      setCreateForWo(urlNewForWo);
      setIsCreateModalOpen(true);
    }
  }

  const closeCreateModal = () => {
    setIsCreateModalOpen(false);
    setCreateForWo(null);
    if (searchParams.has('new') || searchParams.has('wo')) {
      const next = new URLSearchParams(searchParams);
      next.delete('new');
      next.delete('wo');
      setSearchParams(next, { replace: true });
    }
  };

  const changeFilter = (status: string) => {
    setFilterStatus(status);
    if (status !== LATE_FILTER && searchParams.has('late')) {
      const next = new URLSearchParams(searchParams);
      next.delete('late');
      setSearchParams(next, { replace: true });
    }
  };
  const [selectedOrder, setSelectedOrder] = useState<PurchaseOrder | null>(null);
  const [sortField, setSortField] = useState<'folio' | 'vendor' | 'status' | 'total' | 'date'>('folio');
  const [sortDirection, setSortDirection] = useState<'desc' | 'asc'>('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; order: PurchaseOrder } | null>(null);
  // Botón hacia el sistema de compras de la empresa (Configuración → Empresa).
  const [purchaseLink, setPurchaseLink] = useState<PurchaseLink | null>(null);
  useEffect(() => {
    let alive = true;
    getPurchaseLink()
      .then((link) => alive && setPurchaseLink(link))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQ(searchTerm.trim()), 300);
    return () => window.clearTimeout(t);
  }, [searchTerm]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, filterStatus]);

  const fetchOrders = async (background = false) => {
    try {
      if (!background) setIsLoading(true);
      const res = await getPurchaseOrdersPage({
        page: currentPage,
        limit: ORDERS_PER_PAGE,
        status: filterStatus === 'TODOS' || filterStatus === LATE_FILTER ? undefined : filterStatus,
        late: filterStatus === LATE_FILTER ? '1' : undefined,
        q: debouncedQ || undefined,
      });
      setOrders(res.data);
      setTotal(res.total);
      setTotalPages(Math.max(1, res.totalPages));
      setSelectedOrder((prev) => (prev ? res.data.find((o) => o.id === prev.id) ?? prev : null));
    } catch (error) {
      console.error('Error fetching purchase orders:', error);
      setOrders([]);
      setTotal(0);
      setTotalPages(1);
    } finally {
      if (!background) setIsLoading(false);
    }
  };

  useEffect(() => {
    void fetchOrders();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPage, debouncedQ, filterStatus]);

  useSocketRefresh('refresh_purchase_orders', () => fetchOrders(true));

  const calculateTotal = (order: { items: Array<{ quantity: number; unit_cost: number }>; iva_percent?: number | null }) => {
    const subtotal = (order.items || []).reduce(
      (sum, item) => sum + item.quantity * item.unit_cost,
      0
    );
    return poTaxBreakdown(subtotal, order.iva_percent ?? 0).total;
  };

  const handleApprove = async (order: PurchaseOrder) => {
    const ok = (await confirmAction(`¿Aprobar la orden PO-${order.folio.toString().padStart(4, '0')}?`));
    if (!ok) return;
    try {
      await updatePurchaseOrderStatus(order.id, 'APROBADA');
      await fetchOrders(true);
    } catch (caught) {
      const error = asApiError(caught);
      notify(error.response?.data?.error || 'No se pudo aprobar la orden.');
    }
  };

  const handleCancel = async (order: PurchaseOrder) => {
    const ok = (await confirmAction(`¿Cancelar la orden PO-${order.folio.toString().padStart(4, '0')}?`));
    if (!ok) return;
    try {
      await updatePurchaseOrderStatus(order.id, 'CANCELADA');
      await fetchOrders(true);
    } catch (caught) {
      const error = asApiError(caught);
      notify(error.response?.data?.error || 'No se pudo cancelar la orden.');
    }
  };

  const sortedOrders = useMemo(() => {
    return [...orders].sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case 'folio':
          cmp = (a.folio || 0) - (b.folio || 0);
          break;
        case 'vendor':
          cmp = (a.vendor?.name || '').localeCompare(b.vendor?.name || '');
          break;
        case 'status':
          cmp = a.status.localeCompare(b.status);
          break;
        case 'total':
          cmp = calculateTotal(a) - calculateTotal(b);
          break;
        case 'date':
          cmp = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
          break;
      }
      return sortDirection === 'asc' ? cmp : -cmp;
    });
  }, [orders, sortField, sortDirection]);

  const getStatusBadge = (status: string, compact = false) => {
    const pad = compact ? 'px-2 py-0.5 text-[10px]' : 'px-3 py-1 text-xs';
    switch (status) {
      case 'BORRADOR': return <span title="Compra preparada pero aún no aprobada. No afecta inventario ni al proveedor." className={`${pad} bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 rounded-full font-bold border border-slate-200 dark:border-slate-700`}>BORRADOR</span>;
      case 'APROBADA': return <span title="Compra autorizada, lista para enviarse al proveedor." className={`${pad} bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 rounded-full font-bold border border-blue-200 dark:border-blue-900`}>APROBADA</span>;
      case 'ENVIADA': return <span title="Pedido enviado al proveedor; se espera la entrega del material." className={`${pad} bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 rounded-full font-bold border border-amber-200 dark:border-amber-900`}>ENVIADA</span>;
      case 'RECIBIDA': return <span title="Material recibido total o parcialmente; el inventario ya se actualizó con lo que llegó." className={`${pad} bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 rounded-full font-bold border border-emerald-200 dark:border-emerald-900`}>RECIBIDA</span>;
      case 'CANCELADA': return <span title="Compra cancelada; no se espera material ni afecta existencias." className={`${pad} bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300 rounded-full font-bold border border-red-200 dark:border-red-900`}>CANCELADA</span>;
      default: return <span className={`${pad} bg-slate-100 text-slate-700 rounded-full font-bold border border-slate-200`}>{status}</span>;
    }
  };

  return (
    <div className="space-y-3 sm:space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="flex flex-row md:flex-row justify-between items-center gap-2 sm:gap-4 bg-white dark:bg-slate-900 p-3 sm:p-6 rounded-xl sm:rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700">
        <div className="min-w-0 flex-1">
          <h1 className="text-lg sm:text-2xl font-bold text-slate-800 dark:text-slate-100 tracking-tight flex items-center gap-2">
            <ShoppingCart className="text-emerald-600 dark:text-emerald-400 shrink-0" size={22} />
            <span className="truncate"><span className="sm:hidden">Compras</span><span className="hidden sm:inline">Órdenes de Compra</span></span>
          </h1>
          <p className="hidden sm:block text-slate-500 dark:text-slate-300 mt-1 text-sm">Gestiona los pedidos de refacciones a proveedores</p>
        </div>

        <div className="flex flex-row shrink-0 gap-1.5 sm:gap-3">
          {purchaseLink?.url && (
            <a
              href={purchaseLink.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="flex items-center justify-center gap-1.5 px-2.5 py-2 sm:px-5 sm:py-2.5 bg-sky-50 text-sky-700 border border-sky-200 rounded-lg sm:rounded-xl hover:bg-sky-100 transition-all text-sm font-medium shadow-sm"
              title={purchaseLink.label ?? undefined}
            >
              <ExternalLink size={16} />
              <span className="hidden sm:inline">{purchaseLink.label}</span>
            </a>
          )}
          <button
            onClick={() => setIsCreateModalOpen(true)}
            className="flex items-center justify-center gap-1.5 px-2.5 py-2 sm:px-5 sm:py-2.5 bg-emerald-600 text-white rounded-lg sm:rounded-xl hover:bg-emerald-700 transition-all text-sm font-medium shadow-sm shadow-emerald-600/20 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          >
            <Plus size={18} />
            <span className="sm:hidden">Nueva</span>
            <span className="hidden sm:inline">Nueva Orden</span>
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 rounded-xl sm:rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden">
        <div className="p-2.5 sm:p-4 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 flex flex-row justify-between gap-2 sm:gap-4">
          <div className="relative flex-1 min-w-0">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input
              type="text"
              placeholder="Buscar folio, proveedor, ítem, SAP…"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-8 pr-3 py-2 text-sm bg-white dark:bg-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg sm:rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-transparent transition-all shadow-sm"
            />
          </div>
          <div className="relative shrink-0">
            <button
              onClick={() => setIsFilterOpen(!isFilterOpen)}
              className="flex items-center justify-center gap-1.5 px-2.5 sm:px-4 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg sm:rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors text-sm font-medium shadow-sm h-full"
            >
              <Filter size={16} />
              <span className="hidden sm:inline">Filtros</span>
              {filterStatus !== 'TODOS' && <span className={`w-2 h-2 rounded-full ${filterStatus === LATE_FILTER ? 'bg-rose-600' : 'bg-emerald-600'}`}></span>}
            </button>
            {isFilterOpen && (
              <div className="absolute right-0 top-full mt-2 w-48 bg-white dark:bg-slate-900 rounded-xl shadow-lg border border-slate-200 dark:border-slate-700 z-50 overflow-hidden">
                <div className="p-2">
                  <div className="text-xs font-bold text-slate-400 uppercase px-3 py-2">Estado de Orden</div>
                  {['TODOS', 'BORRADOR', 'APROBADA', 'ENVIADA', 'RECIBIDA', 'CANCELADA', LATE_FILTER].map(status => (
                    <button
                      key={status}
                      title={status === LATE_FILTER ? 'Aprobadas o enviadas cuya fecha esperada ya pasó.' : undefined}
                      onClick={() => { changeFilter(status); setIsFilterOpen(false); }}
                      className={`w-full text-left px-3 py-2 text-sm rounded-lg transition-colors ${filterStatus === status ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400 font-bold' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'}`}
                    >
                      {status}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {isLoading ? (
          <div className="flex justify-center items-center py-12 sm:py-20 text-slate-400">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-emerald-600"></div>
          </div>
        ) : total > 0 ? (
          <>
            {/* Lista compacta móvil */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
              {sortedOrders.map((order) => (
                <button
                  key={order.id}
                  type="button"
                  onClick={() => setSelectedOrder(order)}
                  onContextMenu={(e) => { e.preventDefault(); setCtxMenu({ x: e.clientX, y: e.clientY, order }); }}
                  className="w-full text-left px-3 py-2.5 active:bg-slate-50 dark:active:bg-slate-800 flex items-center gap-2 cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
                        PO-{order.folio.toString().padStart(4, '0')}
                      </span>
                      {getStatusBadge(order.status, true)}
                      <LateBadge order={order} compact />
                      <WorkOrderChip order={order} />
                      {order.sap_sp_folio && (
                        <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-violet-50 text-violet-700 border border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-900">
                          SP (SAP): {order.sap_sp_folio}
                        </span>
                      )}
                      {order.sap_oc_folio && (
                        <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-900">
                          OC (SAP): {order.sap_oc_folio}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 truncate">
                      {order.vendor?.name || 'Sin proveedor'}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-500 mt-0.5 flex items-center gap-2">
                      <span>{formatCurrency(calculateTotal(order))}</span>
                      <span>·</span>
                      <span>{order.items.length} ítem(s)</span>
                      <span>·</span>
                      <span>{formatDate(order.created_at)}</span>
                    </div>
                  </div>
                  <ChevronRight size={18} className="text-slate-400 shrink-0" />
                </button>
              ))}
            </div>

            {/* Tabla escritorio */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50/80 dark:bg-slate-900/80 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 uppercase tracking-wider text-[11px] font-bold shadow-md shadow-[#739239]/40 dark:shadow-[#739239]/20 relative z-10">
                  <tr>
                    <th title="Número consecutivo que identifica la orden de compra." className="px-6 py-4 cursor-pointer hover:bg-slate-100/60 dark:hover:bg-slate-800/60 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors group" onClick={() => { setSortField('folio'); setSortDirection(sortField === 'folio' && sortDirection === 'asc' ? 'desc' : 'asc'); }}>
                      <div className="flex items-center gap-1.5">Folio {sortField === 'folio' ? (sortDirection === 'asc' ? <ChevronUp size={14} className="text-emerald-500"/> : <ChevronDown size={14} className="text-emerald-500"/>) : <ChevronUp size={14} className="opacity-0 group-hover:opacity-40 transition-opacity" />}</div>
                    </th>
                    <th title="Proveedor al que se le compra el material." className="px-6 py-4 cursor-pointer hover:bg-slate-100/60 dark:hover:bg-slate-800/60 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors group" onClick={() => { setSortField('vendor'); setSortDirection(sortField === 'vendor' && sortDirection === 'asc' ? 'desc' : 'asc'); }}>
                      <div className="flex items-center gap-1.5">Proveedor {sortField === 'vendor' ? (sortDirection === 'asc' ? <ChevronUp size={14} className="text-emerald-500"/> : <ChevronDown size={14} className="text-emerald-500"/>) : <ChevronUp size={14} className="opacity-0 group-hover:opacity-40 transition-opacity" />}</div>
                    </th>
                    <th title="Borrador → Aprobada → Enviada → Recibida. Cancelada detiene la compra." className="px-6 py-4 cursor-pointer hover:bg-slate-100/60 dark:hover:bg-slate-800/60 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors group" onClick={() => { setSortField('status'); setSortDirection(sortField === 'status' && sortDirection === 'asc' ? 'desc' : 'asc'); }}>
                      <div className="flex items-center gap-1.5">Estado {sortField === 'status' ? (sortDirection === 'asc' ? <ChevronUp size={14} className="text-emerald-500"/> : <ChevronDown size={14} className="text-emerald-500"/>) : <ChevronUp size={14} className="opacity-0 group-hover:opacity-40 transition-opacity" />}</div>
                    </th>
                    <th title="Importe con IVA incluido, calculado con los precios del momento de la compra." className="px-6 py-4 cursor-pointer hover:bg-slate-100/60 dark:hover:bg-slate-800/60 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors group" onClick={() => { setSortField('total'); setSortDirection(sortField === 'total' && sortDirection === 'asc' ? 'desc' : 'asc'); }}>
                      <div className="flex items-center gap-1.5">Total {sortField === 'total' ? (sortDirection === 'asc' ? <ChevronUp size={14} className="text-emerald-500"/> : <ChevronDown size={14} className="text-emerald-500"/>) : <ChevronUp size={14} className="opacity-0 group-hover:opacity-40 transition-opacity" />}</div>
                    </th>
                    <th title="Fecha en que se creó la orden de compra." className="px-6 py-4 cursor-pointer hover:bg-slate-100/60 dark:hover:bg-slate-800/60 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors group" onClick={() => { setSortField('date'); setSortDirection(sortField === 'date' && sortDirection === 'asc' ? 'desc' : 'asc'); }}>
                      <div className="flex items-center gap-1.5">Fecha Creada {sortField === 'date' ? (sortDirection === 'asc' ? <ChevronUp size={14} className="text-emerald-500"/> : <ChevronDown size={14} className="text-emerald-500"/>) : <ChevronUp size={14} className="opacity-0 group-hover:opacity-40 transition-opacity" />}</div>
                    </th>
                    <th className="px-6 py-4 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50">
                  {sortedOrders.map((order) => (
                    <tr
                      key={order.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedOrder(order)}
                      onContextMenu={(e) => { e.preventDefault(); setCtxMenu({ x: e.clientX, y: e.clientY, order }); }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedOrder(order);
                        }
                      }}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors group cursor-pointer"
                    >
                      <td className="px-6 py-4">
                        <div className="font-bold text-slate-800 dark:text-slate-100">PO-{order.folio.toString().padStart(4, '0')}</div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {order.sap_sp_folio && (
                            <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-violet-50 text-violet-700 border border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-900">
                              SP (SAP): {order.sap_sp_folio}
                            </span>
                          )}
                          {order.sap_oc_folio && (
                            <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-900">
                              OC (SAP): {order.sap_oc_folio}
                            </span>
                          )}
                          <WorkOrderChip order={order} />
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="font-medium text-slate-700 dark:text-slate-300">{order.vendor?.name}</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">{order.items.length} ítem(s)</div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {getStatusBadge(order.status)}
                          <LateBadge order={order} />
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="font-medium text-slate-700 dark:text-slate-300">{formatCurrency(calculateTotal(order))}</div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-2 text-slate-600 text-sm">
                          <Calendar size={14} />
                          {formatDate(order.created_at)}
                        </div>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <span
                          className="inline-flex p-2 text-slate-400 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 group-hover:bg-emerald-50 dark:group-hover:bg-emerald-950/30 rounded-lg transition-colors"
                          title="Ver detalles"
                          aria-hidden="true"
                        >
                          <ChevronRight size={20} />
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {total > ORDERS_PER_PAGE && (
              <div className="flex items-center justify-between border-t border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3 sm:px-6">
                <div className="flex flex-1 justify-between sm:hidden">
                  <button
                    type="button"
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                    className="relative inline-flex items-center rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                  >
                    Anterior
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    disabled={currentPage === totalPages}
                    className="relative ml-3 inline-flex items-center rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                  >
                    Siguiente
                  </button>
                </div>
                <div className="hidden sm:flex sm:flex-1 sm:items-center sm:justify-between">
                  <p className="text-sm text-slate-700 dark:text-slate-300">
                    Mostrando{' '}
                    <span className="font-medium">{(currentPage - 1) * ORDERS_PER_PAGE + 1}</span>
                    {' '}a{' '}
                    <span className="font-medium">{Math.min(currentPage * ORDERS_PER_PAGE, total)}</span>
                    {' '}de <span className="font-medium">{total}</span> resultados
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      disabled={currentPage === 1}
                      className="relative inline-flex items-center rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                    >
                      Anterior
                    </button>
                    <button
                      type="button"
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      disabled={currentPage === totalPages}
                      className="relative inline-flex items-center rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                    >
                      Siguiente
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="py-12 sm:py-20 text-center px-4">
            <PackageOpen className="mx-auto text-slate-300 mb-3 sm:mb-4" size={40} />
            <h3 className="text-base sm:text-lg font-bold text-slate-700 dark:text-slate-200 mb-1">No hay órdenes de compra</h3>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {filterStatus === LATE_FILTER && !debouncedQ
                ? 'No hay compras atrasadas.'
                : debouncedQ || filterStatus !== 'TODOS'
                ? 'Ninguna orden coincide con el filtro.'
                : 'Crea una nueva orden para reabastecer tu inventario.'}
            </p>
          </div>
        )}
      </div>

      {isCreateModalOpen && (
        <CreatePOModal
          isOpen={isCreateModalOpen}
          initialWorkOrderId={createForWo || undefined}
          onClose={closeCreateModal}
          onSuccess={() => {
            closeCreateModal();
            void fetchOrders();
          }}
        />
      )}

      {selectedOrder && (
        <PODetailModal
          order={selectedOrder}
          isOpen={!!selectedOrder}
          onClose={() => setSelectedOrder(null)}
          onUpdate={() => {
            void fetchOrders(true);
          }}
        />
      )}

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          title={`PO-${ctxMenu.order.folio.toString().padStart(4, '0')}`}
          onClose={() => setCtxMenu(null)}
          actions={[
            { key: 'open', label: 'Ver detalle', icon: <Eye size={15} />, onClick: () => setSelectedOrder(ctxMenu.order) },
            ...(canManagePurchases && ctxMenu.order.status === 'BORRADOR'
              ? [{ key: 'approve', label: 'Aprobar', icon: <CheckCircle2 size={15} />, onClick: () => void handleApprove(ctxMenu.order) }]
              : []),
            ...(canManagePurchases && (ctxMenu.order.status === 'BORRADOR' || ctxMenu.order.status === 'APROBADA')
              ? [{ key: 'cancel', label: 'Cancelar', icon: <Ban size={15} />, danger: true, onClick: () => void handleCancel(ctxMenu.order) }]
              : []),
          ]}
        />
      )}
    </div>
  );
};
