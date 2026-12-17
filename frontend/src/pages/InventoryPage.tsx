import { useState, useEffect, useMemo, useRef, type MouseEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Package, ArrowRightLeft, Tags, MapPin, Building2, Plus, Search, Edit2, QrCode, AlertCircle, AlertTriangle, Ban, ShoppingCart, Printer, Loader2, X, Download, Filter, DollarSign, Trash2, Table2, LayoutGrid, Copy, MoreVertical, ClipboardList, ShieldCheck, Boxes, ClipboardCheck, ChevronRight } from 'lucide-react';
import { 
  getItems, getItemsPage, getItemById, getTransactions, getTransactionsPage, getTransactionsSummary, getCategories, getLocations, getVendors, getInventorySummary, deleteItem, deleteTransaction, getInventoryShowDiscontinued
} from '../api/inventory';
import type { Item, InventoryTransaction, ItemCategory, ItemLocation, Vendor, InventorySummary, TransactionsSummary, ItemStatusFilter } from '../api/inventory';
import { formatCurrency } from '../utils/currency';
import { LowStockDraftModal } from '../components/inventory/LowStockDraftModal';
import { useAuth } from '../context/AuthContext';
import { isFeatureEnabled } from '../api/features';
import { useFeatureFlags, useModuleEnabled } from '../hooks/useFeatures';
import { ItemModal } from '../components/inventory/ItemModal';
import { ItemsTable } from '../components/inventory/ItemsTable';
import { DataTable } from '../components/common/DataTable';
import { ContextMenu } from '../components/common/ContextMenu';
import { TransactionModal } from '../components/inventory/TransactionModal';
import { TransactionDetailModal } from '../components/inventory/TransactionDetailModal';
import { CatalogModal } from '../components/inventory/CatalogModal';
import { QRDisplayModal } from '../components/common/QRDisplayModal';
import { formatDateTime } from '../utils/dateUtils';
import { QRScannerModal } from '../components/common/QRScannerModal';
import { BulkQRPrintModal } from '../components/common/BulkQRPrintModal';
import { useSocketRefresh } from '../hooks/useSocketRefresh';
import { parseCmmsQr, formatItemQr, formatLocationQr } from '../utils/cmmsQr';
import { downloadWorkbook, excelDateStamp } from '../utils/excelExport';
import { uniqueExportHeaders } from '../utils/workOrderListExport';
import { configuredLabels } from '../api/fieldConfig';
import { customFieldParams, withCustomFieldColumns, type CustomFieldFilterValue } from '../api/customFields';
import { MobileFilterSheet, MobileFiltersButton } from '../components/common/MobileFilterSheet';
import { useIsMobile } from '../hooks/useIsMobile';
import { CustomFieldFilter } from '../components/common/CustomFieldFilter';
import { InfoTip } from '../components/common/InfoTip';
import { FilterScopeFrame } from '../components/common/FilterScopeFrame';
import { mediaUrl } from '../utils/mediaUrl';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { notify, confirmAction } from '../utils/feedback';
import { asApiError } from '../utils/apiError';
import { getOnOrder, type OnOrderEntry } from '../api/purchaseOrders';
import { OnOrderBadge } from '../components/inventory/OnOrderBadge';
import { copyText } from '../utils/copyText';

type TransactionSortKey = 'date' | 'item' | 'user' | 'amount' | 'reason';

function sortTransactions(
  list: InventoryTransaction[],
  sortBy: TransactionSortKey,
  sortDirection: 'asc' | 'desc'
): InventoryTransaction[] {
  return [...list].sort((a, b) => {
    let cmp = 0;
    switch (sortBy) {
      case 'date':
        cmp = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
        break;
      case 'item':
        cmp = (a.item?.name || '').localeCompare(b.item?.name || '');
        break;
      case 'user':
        cmp = (a.user?.name || '').localeCompare(b.user?.name || '');
        break;
      case 'amount':
        cmp = a.amount - b.amount;
        break;
      case 'reason':
        cmp = (a.reason || '').localeCompare(b.reason || '');
        break;
    }
    return sortDirection === 'asc' ? cmp : -cmp;
  });
}

export const InventoryPage = () => {
  const navigate = useNavigate();
  const { user, hasPermission, canWriteOps } = useAuth();
  const canManage = hasPermission('MANAGE_INVENTORY');
  // Con Compras apagado no se ofrecen borradores de OC.
  const purchasesOn = useModuleEnabled('purchases');
  const canManagePurchases = hasPermission('MANAGE_PURCHASES') && purchasesOn;
  const [onOrder, setOnOrder] = useState<Record<string, OnOrderEntry>>({});
  const canUseScanner = hasPermission('USE_QR_SCANNER');
  const canDeleteItems = hasPermission('DELETE_ITEMS');
  const canDeleteMovements = hasPermission('DELETE_INVENTORY_MOVEMENTS');
  const [searchParams, setSearchParams] = useSearchParams();

  const [activeTab, setActiveTab] = useState<'items' | 'transactions' | 'categories' | 'locations' | 'vendors'>('items');
  /** Última pestaña aplicada desde la URL (evita reaplicarla en cada render). */
  const appliedTabRef = useRef<string | null>(null);

  /**
   * Cambia de pestaña y la deja en la URL (`?tab=...`) para que el menú lateral
   * resalte el submódulo correspondiente.
   */
  const changeTab = (tab: 'items' | 'transactions' | 'categories' | 'locations' | 'vendors') => {
    appliedTabRef.current = tab;
    setActiveTab(tab);
    const next = new URLSearchParams(searchParams);
    next.set('tab', tab);
    setSearchParams(next, { replace: true });
  };
  
  const [items, setItems] = useState<Item[]>([]);
  const [serverTransactions, setServerTransactions] = useState<InventoryTransaction[]>([]);
  const [categories, setCategories] = useState<ItemCategory[]>([]);
  const [locations, setLocations] = useState<ItemLocation[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  /** Full catalog for TransactionModal / CatalogModal pickers (loaded on demand). */
  const [pickerItems, setPickerItems] = useState<Item[]>([]);
  const [inventorySummary, setInventorySummary] = useState<InventorySummary | null>(null);
  const [criticalTotal, setCriticalTotal] = useState(0);
  const [criticalNoVendorTotal, setCriticalNoVendorTotal] = useState(0);

  const [isLoading, setIsLoading] = useState(true);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [txLoading, setTxLoading] = useState(false);
  const [txExporting, setTxExporting] = useState(false);
  const [searchTerm, setSearchTerm] = useState(() => searchParams.get('q') ?? '');
  const [itemsSearchQ, setItemsSearchQ] = useState('');
  const [txSearchQ, setTxSearchQ] = useState('');
  const [movementTypeFilter, setMovementTypeFilter] = useState<'ALL' | 'IN' | 'OUT'>('ALL');
  const [txStartDate, setTxStartDate] = useState('');
  const [txEndDate, setTxEndDate] = useState('');
  const [txSummary, setTxSummary] = useState<TransactionsSummary | null>(null);
  // `?lowStock=1` (alerta de Inicio) abre la lista ya filtrada por stock bajo.
  const [showLowStockOnly, setShowLowStockOnly] = useState(() => searchParams.get('lowStock') === '1');
  const [showNoVendorOnly, setShowNoVendorOnly] = useState(false);
  const [itemCustomFilter, setItemCustomFilter] = useState<CustomFieldFilterValue>(null);
  const [showCriticalAssetOnly, setShowCriticalAssetOnly] = useState(false);
  // Estado de los repuestos en la lista: por defecto solo activos, salvo que la empresa muestre
  // también los descontinuados (Configuración → Características). El usuario lo cambia con el selector.
  const [defaultItemStatus, setDefaultItemStatus] = useState<ItemStatusFilter>('active');
  const [itemStatus, setItemStatus] = useState<ItemStatusFilter>('active');
  const isMobile = useIsMobile();
  const [itemFiltersOpen, setItemFiltersOpen] = useState(false);
  const itemStatusTouched = useRef(false);
  const [hiddenDiscontinued, setHiddenDiscontinued] = useState(0);
  const chooseItemStatus = (next: ItemStatusFilter) => {
    itemStatusTouched.current = true;
    setItemStatus(next);
  };
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; item: Item } | null>(null);
  const [txCtxMenu, setTxCtxMenu] = useState<{ x: number; y: number; tx: InventoryTransaction } | null>(null);
  const [sortBy, setSortBy] = useState<'name' | 'code' | 'category' | 'stock'>('name');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');

  const [txSortBy, setTxSortBy] = useState<TransactionSortKey>('date');
  const [txSortDirection, setTxSortDirection] = useState<'asc' | 'desc'>('desc');
  
  // Pagination (repuestos y movimientos por separado)
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsTotal, setItemsTotal] = useState(0);
  const [itemsTotalPages, setItemsTotalPages] = useState(1);
  const [txCurrentPage, setTxCurrentPage] = useState(1);
  const [txTotal, setTxTotal] = useState(0);
  const [txTotalPages, setTxTotalPages] = useState(1);
  const ITEMS_PER_PAGE = 20;
  const itemsAbortRef = useRef<AbortController | null>(null);

  // Modals state
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [isItemModalOpen, setIsItemModalOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState<Item | undefined>(undefined);
  const [isItemReadOnly, setIsItemReadOnly] = useState(true);
  const [qrItem, setQrItem] = useState<Item | null>(null);
  const [qrLocation, setQrLocation] = useState<ItemLocation | null>(null);
  const [itemSelectionMode, setItemSelectionMode] = useState(false);
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(new Set());
  const [bulkItemPrintOpen, setBulkItemPrintOpen] = useState(false);
  /** Vista de repuestos: tabla (por defecto) o tarjetas. Se recuerda en el navegador. */
  const [itemsView, setItemsView] = useState<'table' | 'cards'>(() => {
    try { return localStorage.getItem('manvik-inventory-view') === 'cards' ? 'cards' : 'table'; }
    catch { return 'table'; }
  });
  const changeItemsView = (mode: 'table' | 'cards') => {
    setItemsView(mode);
    try { localStorage.setItem('manvik-inventory-view', mode); } catch { /* preferencia opcional */ }
  };
  const [locationSearchTerm, setLocationSearchTerm] = useState('');
  const [locationSelectionMode, setLocationSelectionMode] = useState(false);
  const [selectedLocationIds, setSelectedLocationIds] = useState<Set<string>>(new Set());
  const [bulkLocationPrintOpen, setBulkLocationPrintOpen] = useState(false);
  const [lowStockDraftOpen, setLowStockDraftOpen] = useState(false);

  const [isTransactionModalOpen, setIsTransactionModalOpen] = useState(false);
  const [preselectedTransactionItemId, setPreselectedTransactionItemId] = useState<string | undefined>(undefined);
  const [isTransactionDetailModalOpen, setIsTransactionDetailModalOpen] = useState(false);
  const [selectedTransaction, setSelectedTransaction] = useState<InventoryTransaction | null>(null);

  const [isCatalogModalOpen, setIsCatalogModalOpen] = useState(false);
  const [catalogType, setCatalogType] = useState<'category' | 'location' | 'vendor'>('category');
  const [selectedCatalogItem, setSelectedCatalogItem] = useState<any>(undefined);
  const [isCatalogReadOnly, setIsCatalogReadOnly] = useState(false);

  const fetchCatalogs = async (backgroundFetch: boolean = false) => {
    if (!backgroundFetch) setIsLoading(true);
    try {
      const [catsRes, locsRes, vendsRes, summaryRes] = await Promise.allSettled([
        getCategories(),
        getLocations(),
        getVendors(),
        getInventorySummary(),
      ]);
      if (catsRes.status === 'fulfilled') setCategories(catsRes.value);
      else console.error('Error fetching categories', catsRes.reason);
      if (locsRes.status === 'fulfilled') setLocations(locsRes.value);
      else console.error('Error fetching locations', locsRes.reason);
      if (vendsRes.status === 'fulfilled') setVendors(vendsRes.value);
      else console.error('Error fetching vendors', vendsRes.reason);
      if (summaryRes.status === 'fulfilled') setInventorySummary(summaryRes.value);
      else console.error('Error fetching inventory summary', summaryRes.reason);
    } catch (error) {
      console.error('Error fetching inventory catalogs', error);
    } finally {
      if (!backgroundFetch) setIsLoading(false);
    }
  };

  const fetchCriticalBadge = async () => {
    try {
      const [critRes, noVendRes] = await Promise.all([
        getItemsPage({ critical: true, page: 1, limit: 200 }),
        getItemsPage({ critical: true, noVendor: true, page: 1, limit: 1 }),
      ]);
      setCriticalTotal(critRes.total);
      setCriticalNoVendorTotal(noVendRes.total);
    } catch (error) {
      console.error('Error fetching critical items', error);
    }
  };

  const fetchOnOrder = async () => {
    try {
      const entries = await getOnOrder();
      setOnOrder(Object.fromEntries(entries.map((entry) => [entry.item_id, entry])));
    } catch {
      /* «En camino» es informativo: si falla no bloquea el inventario */
    }
  };

  const fetchItemsPage = async (backgroundFetch: boolean = false) => {
    itemsAbortRef.current?.abort();
    const ac = new AbortController();
    itemsAbortRef.current = ac;
    if (!backgroundFetch) setItemsLoading(true);
    try {
      const res = await getItemsPage(
        {
          page: currentPage,
          limit: ITEMS_PER_PAGE,
          q: itemsSearchQ || undefined,
          critical: showLowStockOnly || showNoVendorOnly || undefined,
          noVendor: showNoVendorOnly || undefined,
          criticalAsset: showCriticalAssetOnly || undefined,
          status: itemStatus,
          ...customFieldParams(itemCustomFilter),
        },
        ac.signal
      );
      if (ac.signal.aborted) return;
      setItems(res.data);
      setHiddenDiscontinued(res.hiddenDiscontinued ?? 0);
      setItemsTotal(res.total);
      setItemsTotalPages(Math.max(1, res.totalPages));
    } catch (caught) {
      const error = asApiError(caught);
      if (error?.name === 'CanceledError' || error?.code === 'ERR_CANCELED') return;
      console.error('Error fetching items', error);
      setItems([]);
      setItemsTotal(0);
      setItemsTotalPages(1);
    } finally {
      if (!backgroundFetch && !ac.signal.aborted) setItemsLoading(false);
    }
  };

  const ensurePickerItems = async (): Promise<Item[]> => {
    if (pickerItems.length > 0) return pickerItems;
    try {
      const all = await getItems();
      setPickerItems(all);
      return all;
    } catch (error) {
      console.error('Error fetching items for picker', error);
      return [];
    }
  };

  const fetchTransactionsPage = async (backgroundFetch: boolean = false) => {
    if (!backgroundFetch) setTxLoading(true);
    try {
      const res = await getTransactionsPage({
        page: txCurrentPage,
        limit: ITEMS_PER_PAGE,
        movement: movementTypeFilter,
        q: txSearchQ || undefined,
        startDate: txStartDate || undefined,
        endDate: txEndDate || undefined,
      });
      setServerTransactions(res.data);
      setTxTotal(res.total);
      setTxTotalPages(Math.max(1, res.totalPages));
    } catch (error) {
      console.error('Error fetching transactions', error);
      setServerTransactions([]);
      setTxTotal(0);
      setTxTotalPages(1);
    } finally {
      if (!backgroundFetch) setTxLoading(false);
    }
  };

  const refreshInventory = (backgroundFetch: boolean = false) => {
    void fetchCatalogs(backgroundFetch);
    void fetchCriticalBadge();
    void fetchOnOrder();
    setPickerItems([]);
    if (activeTab === 'items') void fetchItemsPage(backgroundFetch);
    if (activeTab === 'transactions') void fetchTransactionsPage(backgroundFetch);
  };

  useEffect(() => {
    void fetchCatalogs();
    void fetchCriticalBadge();
    void fetchOnOrder();
    // Solo al montar: hasPermission del AuthContext no es estable entre renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounce búsqueda de repuestos (server q)
  useEffect(() => {
    if (activeTab !== 'items') return;
    const t = window.setTimeout(() => setItemsSearchQ(searchTerm.trim()), 300);
    return () => window.clearTimeout(t);
  }, [searchTerm, activeTab]);

  // Debounce búsqueda de movimientos (server q)
  useEffect(() => {
    if (activeTab !== 'transactions') return;
    const t = window.setTimeout(() => setTxSearchQ(searchTerm.trim()), 300);
    return () => window.clearTimeout(t);
  }, [searchTerm, activeTab]);

  useEffect(() => {
    if (activeTab !== 'items') return;
    void fetchItemsPage();
    return () => itemsAbortRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, currentPage, itemsSearchQ, showLowStockOnly, showNoVendorOnly, showCriticalAssetOnly, itemStatus, itemCustomFilter]);

  useEffect(() => {
    let alive = true;
    void getInventoryShowDiscontinued().then((show) => {
      if (!alive) return;
      const preferred: ItemStatusFilter = show ? 'all' : 'active';
      setDefaultItemStatus(preferred);
      if (!itemStatusTouched.current) setItemStatus(preferred);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (activeTab !== 'transactions') return;
    void fetchTransactionsPage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, txCurrentPage, movementTypeFilter, txSearchQ, txStartDate, txEndDate]);

  // Flujo de costos (entradas vs salidas) según los filtros de movimientos.
  useEffect(() => {
    if (activeTab !== 'transactions') return;
    void getTransactionsSummary({
      movement: movementTypeFilter,
      q: txSearchQ || undefined,
      startDate: txStartDate || undefined,
      endDate: txEndDate || undefined,
    })
      .then((res) => setTxSummary(res))
      .catch(() => setTxSummary(null));
  }, [activeTab, movementTypeFilter, txSearchQ, txStartDate, txEndDate]);

  useSocketRefresh('refresh_inventory', () => {
    refreshInventory(true);
  });

  // Handle URL parameters (filters / deep links). Espera a que carguen catálogos
  // antes de descartar location/item/scan (evita perder el destino al escanear QR).
  useEffect(() => {
    const next = new URLSearchParams(searchParams);
    let changed = false;

    const filter = next.get('filter');
    if (filter === 'low_stock') {
      setShowLowStockOnly(true);
      setActiveTab('items');
      appliedTabRef.current = 'items';
      next.set('tab', 'items');
      next.delete('filter');
      changed = true;
    }

    // `?drafts=1` (resumen semanal de stock bajo): abre la vista previa de borradores de OC.
    if (next.get('drafts') === '1') {
      if (canManagePurchases) setLowStockDraftOpen(true);
      next.delete('drafts');
      changed = true;
    }

    // La pestaña se CONSERVA en la URL: la barra lateral la usa para resaltar
    // el submódulo activo. Solo se aplica al estado cuando cambia el valor.
    const tab = next.get('tab');
    if (
      (tab === 'locations' || tab === 'items' || tab === 'transactions' || tab === 'categories' || tab === 'vendors') &&
      appliedTabRef.current !== tab
    ) {
      appliedTabRef.current = tab;
      setActiveTab(tab);
    }

    const matchLocation = (code: string) =>
      locations.find(
        (l) =>
          l.id === code ||
          (l.internal_id || '').toLowerCase() === code.toLowerCase()
      );

    const matchItemLocal = (code: string) =>
      items.find(
        (i) =>
          i.id === code ||
          (i.internal_code || '').toLowerCase() === code.toLowerCase()
      );

    const openLocationDetail = (loc: ItemLocation) => {
      setActiveTab('locations');
      appliedTabRef.current = 'locations';
      next.set('tab', 'locations');
      setCatalogType('location');
      setSelectedCatalogItem(loc);
      setIsCatalogReadOnly(true);
      void ensurePickerItems();
      setIsCatalogModalOpen(true);
    };

    const openItemDetail = (item: Item) => {
      setActiveTab('items');
      appliedTabRef.current = 'items';
      next.set('tab', 'items');
      setSelectedItem(item);
      setIsItemReadOnly(true);
      setIsItemModalOpen(true);
    };

    const resolveItemByCode = async (code: string): Promise<Item | undefined> => {
      const local = matchItemLocal(code);
      if (local) return local;
      try {
        const looksLikeUuid =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(code);
        if (looksLikeUuid) {
          const byId = await getItemById(code);
          if (byId) return byId;
        }
        const page = await getItemsPage({ q: code, page: 1, limit: 5 });
        const fromPage = page.data.find(
          (i) =>
            i.id === code ||
            (i.internal_code || '').toLowerCase() === code.toLowerCase()
        );
        if (fromPage) return fromPage;
        const list = await getItems({ q: code });
        return list.find(
          (i) =>
            i.id === code ||
            (i.internal_code || '').toLowerCase() === code.toLowerCase()
        );
      } catch {
        return undefined;
      }
    };

    const locationId = next.get('location');
    if (locationId) {
      if (isLoading) {
        // Catálogo aún no listo: conservar ?location= hasta el siguiente fetch.
      } else {
        const found = matchLocation(locationId);
        if (found) {
          openLocationDetail(found);
          next.delete('location');
          changed = true;
        } else {
          notify(`No se encontró la ubicación «${locationId}».`);
          next.delete('location');
          changed = true;
        }
      }
    }

    const itemId = next.get('item');
    if (itemId && !isLoading) {
      next.delete('item');
      changed = true;
      const local = matchItemLocal(itemId);
      if (local) {
        openItemDetail(local);
      } else {
        void resolveItemByCode(itemId).then((found) => {
          if (found) openItemDetail(found);
          else notify(`No se encontró el repuesto «${itemId}».`);
        });
      }
    }

    // Código sin prefijo de marca (p. ej. E2-0): resolver ubicación o repuesto.
    const scanCode = next.get('scan');
    if (scanCode && !isLoading) {
      next.delete('scan');
      changed = true;
      const loc = matchLocation(scanCode);
      if (loc) {
        openLocationDetail(loc);
      } else {
        const localItem = matchItemLocal(scanCode);
        if (localItem) {
          openItemDetail(localItem);
        } else {
          void resolveItemByCode(scanCode).then((found) => {
            if (found) openItemDetail(found);
            else notify(`No se encontró ubicación ni repuesto con el código «${scanCode}».`);
          });
        }
      }
    }

    if (changed) {
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, items, locations, isLoading, setSearchParams, canManagePurchases]);

  const handleOpenCatalogModal = async (type: 'category' | 'location' | 'vendor', item?: any, readOnly: boolean = false) => {
    setCatalogType(type);
    setSelectedCatalogItem(item);
    setIsCatalogReadOnly(readOnly);
    if (readOnly) await ensurePickerItems();
    setIsCatalogModalOpen(true);
  };

  const handleOpenItemModal = (item?: Item, opts?: { edit?: boolean }) => {
    setSelectedItem(item);
    if (!item) {
      setIsItemReadOnly(false);
    } else if (opts?.edit && canManage) {
      setIsItemReadOnly(false);
    } else {
      setIsItemReadOnly(true);
    }
    setIsItemModalOpen(true);
  };

  const handleDeleteItem = async (item: Item) => {
    const ok = (await confirmAction(
      `¿Eliminar permanentemente «${item.name}»?\n\nEsta acción no se puede deshacer.`
    ));
    if (!ok) return;
    try {
      await deleteItem(item.id);
      void refreshInventory(true);
    } catch (caught) {
      const err = asApiError(caught);
      const data = err?.response?.data;
      if (data?.code === 'HAS_MOVEMENTS') {
        const n = data.movementsCount ?? 0;
        const confirmMovements = (await confirmAction(
          `«${item.name}» tiene ${n} movimiento(s) de inventario registrado(s).\n\n¿Deseas eliminar también esos movimientos?\n\n• Aceptar → elimina el repuesto y sus ${n} movimiento(s).\n• Cancelar → no se elimina nada.`
        ));
        if (!confirmMovements) return;
        try {
          await deleteItem(item.id, true);
          void refreshInventory(true);
        } catch (caught) {
          const err2 = asApiError(caught);
          notify(err2.response?.data?.error || 'No se pudo eliminar el repuesto.');
        }
        return;
      }
      notify(data?.error || 'No se pudo eliminar el repuesto.');
    }
  };

  const handleDeleteTransaction = async (tx: InventoryTransaction) => {
    const ok = (await confirmAction(
      `¿Eliminar este movimiento de «${tx.item?.name || 'repuesto'}» (${tx.amount > 0 ? '+' : ''}${tx.amount})?\n\nSe revertirá el stock actual del repuesto.`
    ));
    if (!ok) return;
    try {
      await deleteTransaction(tx.id);
      void refreshInventory(true);
    } catch (caught) {
      const err = asApiError(caught);
      notify(err.response?.data?.error || 'No se pudo eliminar el movimiento.');
    }
  };

  const handleOpenTransactionModal = async (itemId?: string) => {
    setPreselectedTransactionItemId(itemId);
    await ensurePickerItems();
    setIsTransactionModalOpen(true);
  };

  const handleOpenTransactionDetail = (tx: InventoryTransaction) => {
    setSelectedTransaction(tx);
    setIsTransactionDetailModalOpen(true);
  };

  const tabs = [
    { id: 'items', label: 'Repuestos', icon: <Package size={18} /> },
    { id: 'transactions', label: 'Movimientos', icon: <ArrowRightLeft size={18} /> },
    { id: 'categories', label: 'Categorías', icon: <Tags size={18} /> },
    { id: 'locations', label: 'Ubicaciones', icon: <MapPin size={18} /> },
    { id: 'vendors', label: 'Proveedores', icon: <Building2 size={18} /> }
  ];

  /** Características activas: los módulos desactivados no se ofrecen en los accesos rápidos. */
  const { flags: features } = useFeatureFlags();

  /**
   * En celular el menú lateral no siempre está a la mano: accesos a los demás módulos del
   * grupo Inventario (mismos permisos que en el menú lateral).
   */
  const relatedModules = [
    ...(user?.role !== 'OBSERVADOR' ? [{ to: '/inventory/counts', label: 'Conteos físicos', icon: <ClipboardList size={16} /> }] : []),
    ...(canManage ? [{ to: '/inventory/review', label: 'Revisión', icon: <ShieldCheck size={16} /> }] : []),
    { to: '/kits', label: 'Kits', icon: <Boxes size={16} /> },
    ...(user?.role === 'ADMINISTRADOR' ? [{ to: '/inventory/compliance', label: 'Registro de salidas', icon: <ClipboardCheck size={16} /> }] : []),
  ].filter((m) => isFeatureEnabled(features, m.to));

  /** Sección activa: ahora se navega desde el menú lateral, así que el título lo indica aquí. */
  const activeTabInfo = tabs.find((tab) => tab.id === activeTab) ?? tabs[0];

  const filteredLocations = useMemo(() => {
    if (!locationSearchTerm) return locations;
    const term = locationSearchTerm.toLowerCase();
    return locations.filter(l =>
      (l.name || '').toLowerCase().includes(term) ||
      (l.internal_id || '').toLowerCase().includes(term)
    );
  }, [locations, locationSearchTerm]);

  // Reset pagination when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, showLowStockOnly, showNoVendorOnly, showCriticalAssetOnly, itemStatus, itemCustomFilter]);

  useEffect(() => {
    setTxCurrentPage(1);
  }, [searchTerm, movementTypeFilter, activeTab, txStartDate, txEndDate]);

  // Página del servidor; orden de columnas solo sobre la página actual
  const paginatedItems = useMemo(() => {
    return [...items].sort((a, b) => {
      let cmp: number;
      switch (sortBy) {
        case 'name':
          cmp = (a.name || '').localeCompare(b.name || '');
          break;
        case 'code':
          cmp = (a.internal_code || '').localeCompare(b.internal_code || '');
          break;
        case 'category':
          cmp = (a.category?.name || '').localeCompare(b.category?.name || '');
          break;
        case 'stock':
          cmp = a.stock - b.stock;
          break;
        default:
          cmp = 0;
      }
      return sortDirection === 'asc' ? cmp : -cmp;
    });
  }, [items, sortBy, sortDirection]);

  const paginatedTransactions = useMemo(
    () => sortTransactions(serverTransactions, txSortBy, txSortDirection),
    [serverTransactions, txSortBy, txSortDirection]
  );

  const filterCriticalStock = () => {
    setShowNoVendorOnly(false);
    setItemStatus((prev) => (prev === 'discontinued' ? defaultItemStatus : prev));
    setShowLowStockOnly(true);
    changeTab('items');
  };

  const filterCriticalWithoutVendor = (event?: MouseEvent) => {
    event?.stopPropagation();
    setShowLowStockOnly(false);
    setItemStatus((prev) => (prev === 'discontinued' ? defaultItemStatus : prev));
    setShowNoVendorOnly(true);
    setShowCriticalAssetOnly(false);
    changeTab('items');
  };

  const filterCriticalAssets = () => {
    setShowLowStockOnly(false);
    setShowNoVendorOnly(false);
    setItemStatus((prev) => (prev === 'discontinued' ? defaultItemStatus : prev));
    setShowCriticalAssetOnly(true);
    changeTab('items');
  };

  const filterDiscontinued = () => {
    setShowLowStockOnly(false);
    setShowNoVendorOnly(false);
    setShowCriticalAssetOnly(false);
    chooseItemStatus('discontinued');
    changeTab('items');
  };

  const clearStockFilters = () => {
    setShowLowStockOnly(false);
    setShowNoVendorOnly(false);
    setShowCriticalAssetOnly(false);
    setItemStatus((prev) => (prev === 'discontinued' ? defaultItemStatus : prev));
  };

  const sortItemsClient = (list: Item[]) => {
    return [...list].sort((a, b) => {
      let cmp: number;
      switch (sortBy) {
        case 'name':
          cmp = (a.name || '').localeCompare(b.name || '');
          break;
        case 'code':
          cmp = (a.internal_code || '').localeCompare(b.internal_code || '');
          break;
        case 'category':
          cmp = (a.category?.name || '').localeCompare(b.category?.name || '');
          break;
        case 'stock':
          cmp = a.stock - b.stock;
          break;
        default:
          cmp = 0;
      }
      return sortDirection === 'asc' ? cmp : -cmp;
    });
  };

  const handleExportItemsExcel = async () => {
    try {
      let list = await getItems({
        q: itemsSearchQ || undefined,
        critical: showLowStockOnly || showNoVendorOnly || undefined,
        noVendor: showNoVendorOnly || undefined,
        criticalAsset: showCriticalAssetOnly || undefined,
        status: itemStatus,
        ...customFieldParams(itemCustomFilter),
      });
      // Backend non-paginated critical only marks is_active; enforce stock filter client-side.
      if (showLowStockOnly || showNoVendorOnly) {
        list = list.filter((i) => i.is_active && i.stock <= i.minimum_inventory);
      }
      if (showNoVendorOnly) {
        list = list.filter((i) => !i.vendor_id);
      }
      list = sortItemsClient(list);
      // Encabezados con los nombres configurados en «Campos de Manvik» (M-4).
      const lbl = await configuredLabels('ITEM');
      const headers = uniqueExportHeaders([
        'Código',
        'Nombre',
        lbl.category || 'Categoría',
        lbl.location || 'Ubicación',
        lbl.vendor || 'Proveedor',
        'Stock',
        lbl.minimum_inventory || 'Mínimo',
        lbl.uom || 'UOM',
        lbl.cost || 'Costo compra',
        'Estado',
      ]);
      const rows = list.map((i) => {
        const values: Array<string | number> = [
          i.internal_code || '',
          i.name || '',
          i.category?.name || '',
          i.location?.name || '',
          i.vendor?.name || '',
          i.stock,
          i.minimum_inventory,
          i.uom || '',
          i.purchase_cost ?? '',
          i.is_active ? 'Activo' : 'Descontinuado',
        ];
        return Object.fromEntries(headers.map((h, idx) => [h, values[idx]]));
      });
      // Columnas de campos personalizados al final (M-8).
      const rowsWithCustom = await withCustomFieldColumns('ITEM', list, rows);
      downloadWorkbook(`inventario_${excelDateStamp()}.xlsx`, [{ name: 'Repuestos', rows: rowsWithCustom }]);
    } catch (error) {
      console.error('Error exporting items', error);
      notify('No se pudo exportar el inventario.');
    }
  };

  const handleExportTransactionsExcel = async () => {
    if (txExporting) return;
    setTxExporting(true);
    try {
      // Sin page/limit: el backend devuelve todo el historial que coincide con los filtros.
      const list = await getTransactions({
        movement: movementTypeFilter,
        q: searchTerm.trim() || undefined,
        startDate: txStartDate || undefined,
        endDate: txEndDate || undefined,
      });
      if (list.length === 0) {
        notify('No hay movimientos que coincidan con los filtros actuales.');
        return;
      }
      const rows = sortTransactions(list, txSortBy, txSortDirection).map((tx) => ({
        Fecha: formatDateTime(tx.created_at),
        Tipo: tx.amount > 0 ? 'Entrada' : 'Salida',
        Código: tx.item?.internal_code || '',
        Repuesto: tx.item?.name || '',
        UOM: tx.item?.uom || '',
        Cantidad: tx.amount,
        'Costo unitario': tx.unit_cost ?? '',
        Valor: tx.unit_cost != null ? Math.abs(tx.amount) * tx.unit_cost : '',
        Usuario: tx.user?.name || '',
        Motivo: tx.reason || '',
      }));
      const rangeTag = txStartDate || txEndDate
        ? `${txStartDate || 'inicio'}_${txEndDate || 'fin'}`
        : excelDateStamp();
      downloadWorkbook(`movimientos_${rangeTag}.xlsx`, [{ name: 'Movimientos', rows }]);
    } catch (error) {
      console.error('Error exporting transactions', error);
      notify('No se pudo exportar el historial de movimientos.');
    } finally {
      setTxExporting(false);
    }
  };

  const lowStockCount = criticalTotal || inventorySummary?.low_stock_count || 0;

  const copyItemText = async (text: string, what: string) => {
    if (await copyText(text)) notify(`${what} copiado`, 'success');
    else notify(`No se pudo copiar el ${what.toLowerCase()}.`, 'error');
  };

  const handleCreateDraftPurchaseOrders = (event?: MouseEvent) => {
    event?.stopPropagation();
    if (lowStockCount === 0) {
      notify('No hay repuestos con stock bajo.');
      return;
    }
    setLowStockDraftOpen(true);
  };

  const resolveItemByCode = async (code: string): Promise<Item | undefined> => {
    const local = items.find(
      (i) =>
        i.id === code ||
        (i.internal_code || '').toLowerCase() === code.toLowerCase()
    );
    if (local) return local;
    try {
      const looksLikeUuid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(code);
      if (looksLikeUuid) {
        const byId = await getItemById(code);
        if (byId) return byId;
      }
      const page = await getItemsPage({ q: code, page: 1, limit: 5 });
      const fromPage = page.data.find(
        (i) =>
          i.id === code ||
          (i.internal_code || '').toLowerCase() === code.toLowerCase()
      );
      if (fromPage) return fromPage;
      const list = await getItems({ q: code });
      return list.find(
        (i) =>
          i.id === code ||
          (i.internal_code || '').toLowerCase() === code.toLowerCase()
      );
    } catch {
      return undefined;
    }
  };

  const handleScan = async (scanned: string) => {
    const parsed = parseCmmsQr(scanned);
    const code = parsed.id;
    if (!code) {
      notify('No se leyó ningún código QR.');
      return;
    }

    const matchLocation = () =>
      locations.find(
        (l) =>
          l.id === code ||
          (l.internal_id || '').toLowerCase() === code.toLowerCase()
      );

    if (parsed.kind === 'location' || activeTab === 'locations') {
      const location = matchLocation();
      if (location) {
        handleOpenCatalogModal('location', location, true);
      } else {
        notify('No se encontró ninguna ubicación con el código escaneado.');
      }
      return;
    }

    if (parsed.kind === 'item' || activeTab === 'items') {
      const item = await resolveItemByCode(code);
      if (item) {
        handleOpenItemModal(item);
      } else {
        notify('No se encontró ningún repuesto con el código escaneado.');
      }
      return;
    }

    // Sin prefijo: ubicación primero, luego repuesto.
    const location = matchLocation();
    if (location) {
      handleOpenCatalogModal('location', location, true);
      return;
    }
    const item = await resolveItemByCode(code);
    if (item) {
      handleOpenItemModal(item);
      return;
    }
    notify('No se encontró ubicación ni repuesto con el código escaneado.');
  };

  const toggleItemSelection = (id: string) => {
    setSelectedItemIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulkDeleteItems = async () => {
    const ids = Array.from(selectedItemIds);
    if (ids.length === 0) return;
    const ok = (await confirmAction(
      `¿Eliminar ${ids.length} repuesto(s) seleccionado(s)?\n\nEsta acción no se puede deshacer. Los repuestos con movimientos te preguntarán si también quieres borrarlos; los que tengan planes u órdenes de compra no se eliminarán.`
    ));
    if (!ok) return;

    let deleted = 0;
    let failed = 0;
    for (const id of ids) {
      const item = items.find((i) => i.id === id);
      const name = item?.name || 'Repuesto';
      try {
        await deleteItem(id);
        deleted++;
      } catch (caught) {
        const err = asApiError(caught);
        const data = err?.response?.data;
        if (data?.code === 'HAS_MOVEMENTS') {
          const m = data.movementsCount ?? 0;
          const confirmMovements = (await confirmAction(
            `«${name}» tiene ${m} movimiento(s). ¿Eliminar también sus movimientos?\n\n• Aceptar → elimina repuesto + movimientos.\n• Cancelar → omitir este repuesto.`
          ));
          if (!confirmMovements) {
            failed++;
            continue;
          }
          try {
            await deleteItem(id, true);
            deleted++;
          } catch {
            failed++;
          }
        } else {
          failed++;
        }
      }
    }

    setSelectedItemIds(new Set());
    setItemSelectionMode(false);
    void refreshInventory(true);

    if (failed > 0) {
      notify(`Se eliminaron ${deleted} repuesto(s). ${failed} no se pudieron eliminar (planes/OC o error).`);
    }
  };

  const renderContent = () => {
    if (isLoading) {
      return (
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-emerald-500"></div>
        </div>
      );
    }

    switch (activeTab) {
      case 'items':
        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {/* Selector de vista: tabla o tarjetas (en celular siempre tarjetas) */}
              <div className="ml-auto hidden sm:flex overflow-hidden rounded-xl border border-slate-200 text-sm dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => changeItemsView('table')}
                  aria-pressed={itemsView === 'table'}
                  title="Vista de tabla"
                  className={`flex items-center gap-1.5 px-3 py-2 font-medium transition-colors ${
                    itemsView === 'table'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                  }`}
                >
                  <Table2 size={15} /> <span className="hidden sm:inline">Tabla</span>
                </button>
                <button
                  type="button"
                  onClick={() => changeItemsView('cards')}
                  aria-pressed={itemsView === 'cards'}
                  title="Vista de tarjetas"
                  className={`flex items-center gap-1.5 px-3 py-2 font-medium transition-colors ${
                    itemsView === 'cards'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                  }`}
                >
                  <LayoutGrid size={15} /> <span className="hidden sm:inline">Tarjetas</span>
                </button>
              </div>
              {itemSelectionMode && (
                <>
                  <button
                    type="button"
                    onClick={() => setSelectedItemIds(new Set(paginatedItems.map((item) => item.id)))}
                    className="text-sm text-emerald-700 underline"
                  >
                    Seleccionar página ({paginatedItems.length})
                  </button>
                  <button
                    type="button"
                    disabled={selectedItemIds.size === 0}
                    onClick={() => setBulkItemPrintOpen(true)}
                    className="ml-auto flex items-center gap-2 px-3 py-1.5 text-sm font-medium bg-emerald-600 text-white rounded-lg disabled:opacity-50"
                  >
                    <Printer size={14} /> Imprimir ({selectedItemIds.size})
                  </button>
                  {canDeleteItems && (
                    <button
                      type="button"
                      disabled={selectedItemIds.size === 0}
                      onClick={() => void handleBulkDeleteItems()}
                      className="flex items-center gap-2 px-3 py-1.5 text-sm font-medium bg-red-600 text-white rounded-lg disabled:opacity-50"
                    >
                      <Trash2 size={14} /> Eliminar ({selectedItemIds.size})
                    </button>
                  )}
                </>
              )}
            </div>

            {/* Vista de tarjetas: en móvil siempre; en escritorio si se elige */}
            <div
              className={
                itemsView === 'cards'
                  ? 'stagger grid gap-3 sm:grid-cols-2 xl:grid-cols-3'
                  : 'block sm:hidden space-y-2.5'
              }
            >
              {itemsLoading && (
                <div className="bg-white p-8 rounded-2xl shadow-sm border border-slate-200 text-center text-slate-500">
                  <div className="inline-flex items-center gap-2">
                    <Loader2 size={18} className="animate-spin text-emerald-600" />
                    Cargando repuestos…
                  </div>
                </div>
              )}
              {!itemsLoading && paginatedItems.map((item) => {
                const low = item.stock <= item.minimum_inventory;
                return (
                <div
                  key={item.id}
                  onClick={() => itemSelectionMode ? toggleItemSelection(item.id) : handleOpenItemModal(item)}
                  onContextMenu={(e) => { if (!itemSelectionMode) { e.preventDefault(); setCtxMenu({ x: e.clientX, y: e.clientY, item }); } }}
                  className={`bg-white dark:bg-slate-900 px-3 py-2.5 rounded-xl border-l-4 border shadow-sm active:bg-slate-50 dark:active:bg-slate-800 transition-colors cursor-pointer ${low ? 'border-l-rose-400' : 'border-l-emerald-400'} ${item.is_active === false ? 'opacity-60 ' : ''}${
                    itemSelectionMode && selectedItemIds.has(item.id)
                      ? 'border-emerald-400 ring-2 ring-emerald-200'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    {itemSelectionMode && (
                      <input
                        type="checkbox"
                        checked={selectedItemIds.has(item.id)}
                        onChange={() => toggleItemSelection(item.id)}
                        onClick={(event) => event.stopPropagation()}
                        className="mt-1 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                      />
                    )}
                    {item.image_url ? (
                      <img src={mediaUrl(item.image_url)} alt={item.name} className="h-11 w-11 shrink-0 object-cover rounded-lg border border-slate-200 dark:border-slate-700" />
                    ) : (
                      <div className="h-11 w-11 shrink-0 bg-slate-100 dark:bg-slate-800 rounded-lg flex items-center justify-center text-slate-400">
                        <Package size={20} />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400">{item.internal_code}</span>
                        {item.is_active === false && (
                          <span title="Descontinuado: ya no se compra ni se consume, pero conserva su historial." className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold uppercase bg-rose-100 text-rose-700">
                            Descontinuado
                          </span>
                        )}
                      </div>
                      <h3 className="font-bold text-slate-900 dark:text-slate-100 text-sm leading-snug line-clamp-2 break-words">{item.name}</h3>
                      <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                        <span title="Familia del repuesto; agrupa búsquedas y reportes.">{item.category?.name || 'Sin categoría'}</span>
                        <span> · </span>
                        <span title="Lugar físico donde está guardado el repuesto.">{item.location?.name || 'Sin ubicación'}</span>
                      </p>
                    </div>
                    <div className="shrink-0 text-right" title="Cantidad disponible hoy. Sube con entradas y baja con salidas o consumos de OT.">
                      <div className={`text-lg font-black leading-none tabular-nums ${low ? 'text-rose-600' : 'text-emerald-600'}`}>{item.stock}</div>
                      <div className="mt-0.5 text-[10px] font-medium uppercase text-slate-400">{item.uom}</div>
                    </div>
                  </div>

                  {(onOrder[item.id] || (!item.vendor_id && low)) && (
                    <div className="mt-1.5 flex flex-wrap justify-end gap-1.5">
                      {!item.vendor_id && low && (
                        <span title="Está por debajo del mínimo y no tiene proveedor asignado: no se puede incluir en una compra automática." className="inline-flex px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                          Sin proveedor
                        </span>
                      )}
                      {onOrder[item.id] && <OnOrderBadge entry={onOrder[item.id]} uom={item.uom} />}
                    </div>
                  )}

                  <div className="mt-2 flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                    <button
                      onClick={(e) => { e.stopPropagation(); handleOpenTransactionModal(item.id); }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 rounded-lg transition-colors"
                    >
                      <ArrowRightLeft size={14} /> Movimiento
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        setCtxMenu({ x: r.right, y: r.bottom, item });
                      }}
                      className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                      title="Acciones"
                      aria-label={`Acciones de ${item.name}`}
                    >
                      <MoreVertical size={17} />
                    </button>
                  </div>
                </div>
                );
              })}
              {!itemsLoading && itemsTotal === 0 && (
                <div className="bg-white p-8 rounded-2xl shadow-sm border border-slate-200 text-center text-slate-500">
                  No se encontraron repuestos{hiddenDiscontinued > 0 ? ' activos' : ''}.
                </div>
              )}
            </div>

                        {/* Vista de tabla */}
            {itemsView === 'table' && (
              <div className="hidden sm:block">
                <ItemsTable
                  items={paginatedItems}
                  onOrder={onOrder}
                  isLoading={itemsLoading}
                  sortBy={sortBy}
                  sortDirection={sortDirection}
                  onSort={(key, direction) => {
                    if (direction) {
                      setSortBy(key);
                      setSortDirection(direction);
                      return;
                    }
                    if (sortBy === key) {
                      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
                    } else {
                      setSortBy(key);
                      setSortDirection('asc');
                    }
                  }}
                  onOpen={(item) => handleOpenItemModal(item)}
                  onTransaction={(id) => handleOpenTransactionModal(id)}
                  onQr={(item) => setQrItem(item)}
                  onEdit={(item) => handleOpenItemModal(item, { edit: true })}
                  onContextMenu={(event, item) => {
                    if (!itemSelectionMode) {
                      event.preventDefault();
                      setCtxMenu({ x: event.clientX, y: event.clientY, item });
                    }
                  }}
                  selectionMode={itemSelectionMode}
                  selectedIds={selectedItemIds}
                  onToggleSelect={toggleItemSelection}
                  canManage={canManage}
                  emptyMessage="No se encontraron repuestos."
                />
              </div>
            )}

            {/* Pagination Controls */}
            {!itemsLoading && itemStatus === 'active' && hiddenDiscontinued > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
                <Ban size={15} className="shrink-0 text-slate-400" />
                <span>
                  {hiddenDiscontinued === 1
                    ? 'Hay 1 repuesto descontinuado que coincide con tu búsqueda.'
                    : `Hay ${hiddenDiscontinued} repuestos descontinuados que coinciden con tu búsqueda.`}
                </span>
                <button
                  type="button"
                  onClick={() => chooseItemStatus('all')}
                  className="font-bold text-emerald-700 hover:underline dark:text-emerald-400"
                >
                  Verlos
                </button>
              </div>
            )}
            {itemsTotal > ITEMS_PER_PAGE && (
              <div className="flex items-center justify-between bg-white px-4 py-3 sm:px-6 rounded-2xl border border-slate-200 shadow-sm mt-4">
                <div className="flex flex-1 justify-between sm:hidden">
                  <button
                    onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                    className="relative inline-flex items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Anterior
                  </button>
                  <button
                    onClick={() => setCurrentPage(p => Math.min(itemsTotalPages, p + 1))}
                    disabled={currentPage === itemsTotalPages}
                    className="relative ml-3 inline-flex items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Siguiente
                  </button>
                </div>
                <div className="hidden sm:flex sm:flex-1 sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm text-slate-700">
                      Mostrando <span className="font-medium">{((currentPage - 1) * ITEMS_PER_PAGE) + 1}</span> a <span className="font-medium">{Math.min(currentPage * ITEMS_PER_PAGE, itemsTotal)}</span> de{' '}
                      <span className="font-medium">{itemsTotal}</span> resultados
                    </p>
                  </div>
                  <div>
                    <nav className="isolate inline-flex -space-x-px rounded-xl shadow-sm" aria-label="Pagination">
                      <button
                        onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                        disabled={currentPage === 1}
                        className="relative inline-flex items-center rounded-l-xl px-2 py-2 text-slate-400 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 focus:z-20 focus:outline-offset-0 disabled:opacity-50"
                      >
                        <span className="sr-only">Anterior</span>
                        <svg className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                          <path fillRule="evenodd" d="M12.79 5.23a.75.75 0 01-.02 1.06L8.832 10l3.938 3.71a.75.75 0 11-1.04 1.08l-4.5-4.25a.75.75 0 010-1.08l4.5-4.25a.75.75 0 011.06.02z" clipRule="evenodd" />
                        </svg>
                      </button>
                      {[...Array(itemsTotalPages)].map((_, i) => {
                        // Simplified page numbers logic to avoid too many buttons
                        if (
                          i === 0 || 
                          i === itemsTotalPages - 1 || 
                          (i >= currentPage - 2 && i <= currentPage)
                        ) {
                          return (
                            <button
                              key={i + 1}
                              onClick={() => setCurrentPage(i + 1)}
                              className={`relative inline-flex items-center px-4 py-2 text-sm font-semibold focus:z-20 focus:outline-offset-0 ${
                                currentPage === i + 1
                                  ? 'z-10 bg-blue-600 text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600'
                                  : 'text-slate-900 ring-1 ring-inset ring-slate-300 hover:bg-slate-50'
                              }`}
                            >
                              {i + 1}
                            </button>
                          );
                        } else if (
                          i === 1 && currentPage > 3 ||
                          i === itemsTotalPages - 2 && currentPage < itemsTotalPages - 2
                        ) {
                          return <span key={i} className="relative inline-flex items-center px-4 py-2 text-sm font-semibold text-slate-700 ring-1 ring-inset ring-slate-300">...</span>;
                        }
                        return null;
                      })}
                      <button
                        onClick={() => setCurrentPage(p => Math.min(itemsTotalPages, p + 1))}
                        disabled={currentPage === itemsTotalPages}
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
        );

      case 'transactions':
        return (
          <FilterScopeFrame
            title="Movimientos filtrados"
            icon={Filter}
            tone="blue"
            className="mb-0"
            hint="La búsqueda, el tipo y las fechas aplican a la tabla y al Excel. El Excel incluye todos los movimientos filtrados, no solo la página visible."
            toolbar={
              <>
                <div className="flex-1 min-w-[200px] bg-slate-50 dark:bg-slate-800 p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center">
                  <div className="pl-2 pr-2 text-slate-400">
                    <Search size={18} />
                  </div>
                  <input
                    type="text"
                    placeholder="Buscar en movimientos (ej. PO-25, Recepción)..."
                    className="w-full bg-transparent border-none focus:ring-0 text-slate-700 dark:text-slate-200 placeholder-slate-400 px-1 py-1.5 text-sm outline-none"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                  />
                </div>
                <SearchableSelect
                  value={movementTypeFilter}
                  onChange={(v) => setMovementTypeFilter(v as 'ALL' | 'IN' | 'OUT')}
                  options={[
                    { value: 'ALL', label: 'Todos los movimientos' },
                    { value: 'IN', label: 'Solo entradas' },
                    { value: 'OUT', label: 'Solo bajas' },
                  ]}
                  placeholder="Buscar…"
                  title="Tipo de movimiento"
                  inputClassName="px-3 py-2 pr-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-sm font-semibold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <input
                  type="date"
                  value={txStartDate}
                  onChange={(e) => setTxStartDate(e.target.value)}
                  title="Desde"
                  className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <input
                  type="date"
                  value={txEndDate}
                  onChange={(e) => setTxEndDate(e.target.value)}
                  title="Hasta"
                  className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <button
                  type="button"
                  onClick={handleExportTransactionsExcel}
                  disabled={txExporting}
                  title="Exporta a Excel todos los movimientos que coinciden con los filtros actuales, no solo la página visible."
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm transition-colors hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-emerald-800 dark:hover:bg-emerald-950/30 dark:hover:text-emerald-300"
                >
                  {txExporting ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
                  <span>{txExporting ? 'Exportando…' : 'Excel'}</span>
                </button>
              </>
            }
          >
          {txSummary && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 sm:px-6 py-3 bg-slate-50 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-700 text-sm">
              <span className="flex items-center gap-1.5">
                <ArrowRightLeft size={15} className="text-slate-400" />
                <span className="text-slate-500 dark:text-slate-400">Entradas:</span>
                <span className="font-bold text-emerald-600 dark:text-emerald-400">{formatCurrency(txSummary.totalIn)}</span>
                <span className="text-xs text-slate-400">({txSummary.countIn})</span>
              </span>
              <span className="flex items-center gap-1.5">
                <ArrowRightLeft size={15} className="text-slate-400" />
                <span className="text-slate-500 dark:text-slate-400">Salidas:</span>
                <span className="font-bold text-rose-600 dark:text-rose-400">{formatCurrency(txSummary.totalOut)}</span>
                <span className="text-xs text-slate-400">({txSummary.countOut})</span>
              </span>
            </div>
          )}
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
            <DataTable
              storageKey="manvik-inv-transactions"
              rows={paginatedTransactions}
              rowKey={(tx) => tx.id}
              isLoading={txLoading}
              sortBy={txSortBy}
              sortDirection={txSortDirection}
              onSort={(key, direction) => {
                if (direction) {
                  setTxSortBy(key as typeof txSortBy);
                  setTxSortDirection(direction);
                  return;
                }
                setTxSortBy(key as typeof txSortBy);
                setTxSortDirection(txSortBy === key && txSortDirection === 'asc' ? 'desc' : 'asc');
              }}
              onOpen={(tx) => handleOpenTransactionDetail(tx)}
              onContextMenu={(event, tx) => {
                if (canDeleteMovements) {
                  event.preventDefault();
                  setTxCtxMenu({ x: event.clientX, y: event.clientY, tx });
                }
              }}
              columns={[
                {
                  key: 'date',
                  label: 'Fecha',
                  defaultWidth: 170,
                  sortKey: 'date',
                  render: (tx) => <span className="whitespace-nowrap text-slate-600 dark:text-slate-300">{formatDateTime(tx.created_at)}</span>,
                },
                {
                  key: 'item',
                  label: 'Repuesto',
                  defaultWidth: 280,
                  sortKey: 'item',
                  render: (tx) => <span className="truncate font-medium text-slate-900 dark:text-slate-100">{tx.item?.name}</span>,
                },
                {
                  key: 'user',
                  label: 'Usuario',
                  defaultWidth: 180,
                  sortKey: 'user',
                  render: (tx) => <span className="truncate text-slate-600 dark:text-slate-300">{tx.user?.name}</span>,
                },
                {
                  key: 'amount',
                  label: 'Cantidad',
                  defaultWidth: 110,
                  align: 'right',
                  sortKey: 'amount',
                  render: (tx) => (
                    <span className={`inline-flex items-center rounded px-2 py-1 text-xs font-bold ${
                      tx.amount > 0
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                    }`}>
                      {tx.amount > 0 ? '+' : ''}{tx.amount}
                    </span>
                  ),
                },
                {
                  key: 'reason',
                  label: 'Motivo',
                  defaultWidth: 260,
                  sortKey: 'reason',
                  render: (tx) => <span className="truncate text-slate-500 dark:text-slate-400" title={tx.reason || undefined}>{tx.reason}</span>,
                },
              ]}
              renderCard={(tx) => (
                <div className="flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900 dark:text-slate-100">{tx.item?.name}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">{formatDateTime(tx.created_at)}</p>
                    </div>
                    <span className={`shrink-0 rounded px-2 py-1 text-xs font-bold ${
                      tx.amount > 0
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                    }`}>
                      {tx.amount > 0 ? '+' : ''}{tx.amount}
                    </span>
                  </div>
                  <p className="truncate text-xs text-slate-600 dark:text-slate-300">{tx.reason}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Registró: {tx.user?.name}</p>
                </div>
              )}
              emptyMessage={
                txSearchQ || movementTypeFilter !== 'ALL'
                  ? 'Ningún movimiento coincide con el filtro.'
                  : 'No hay movimientos registrados.'
              }
            />
            {txTotal > ITEMS_PER_PAGE && (
              <div className="flex items-center justify-between border-t border-slate-200 bg-white px-4 py-3 sm:px-6">
                <div className="flex flex-1 justify-between sm:hidden">
                  <button
                    type="button"
                    onClick={() => setTxCurrentPage((p) => Math.max(1, p - 1))}
                    disabled={txCurrentPage === 1}
                    className="relative inline-flex items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Anterior
                  </button>
                  <button
                    type="button"
                    onClick={() => setTxCurrentPage((p) => Math.min(txTotalPages, p + 1))}
                    disabled={txCurrentPage === txTotalPages}
                    className="relative ml-3 inline-flex items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Siguiente
                  </button>
                </div>
                <div className="hidden sm:flex sm:flex-1 sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm text-slate-700">
                      Mostrando{' '}
                      <span className="font-medium">
                        {(txCurrentPage - 1) * ITEMS_PER_PAGE + 1}
                      </span>{' '}
                      a{' '}
                      <span className="font-medium">
                        {Math.min(txCurrentPage * ITEMS_PER_PAGE, txTotal)}
                      </span>{' '}
                      de <span className="font-medium">{txTotal}</span> resultados
                    </p>
                  </div>
                  <div>
                    <nav className="isolate inline-flex -space-x-px rounded-xl shadow-sm" aria-label="Paginación movimientos">
                      <button
                        type="button"
                        onClick={() => setTxCurrentPage((p) => Math.max(1, p - 1))}
                        disabled={txCurrentPage === 1}
                        className="relative inline-flex items-center rounded-l-xl px-2 py-2 text-slate-400 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 focus:z-20 focus:outline-offset-0 disabled:opacity-50"
                      >
                        <span className="sr-only">Anterior</span>
                        <svg className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                          <path fillRule="evenodd" d="M12.79 5.23a.75.75 0 01-.02 1.06L8.832 10l3.938 3.71a.75.75 0 11-1.04 1.08l-4.5-4.25a.75.75 0 010-1.08l4.5-4.25a.75.75 0 011.06.02z" clipRule="evenodd" />
                        </svg>
                      </button>
                      {[...Array(txTotalPages)].map((_, i) => {
                        if (
                          i === 0 ||
                          i === txTotalPages - 1 ||
                          (i >= txCurrentPage - 2 && i <= txCurrentPage)
                        ) {
                          return (
                            <button
                              type="button"
                              key={i + 1}
                              onClick={() => setTxCurrentPage(i + 1)}
                              className={`relative inline-flex items-center px-4 py-2 text-sm font-semibold focus:z-20 focus:outline-offset-0 ${
                                txCurrentPage === i + 1
                                  ? 'z-10 bg-blue-600 text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600'
                                  : 'text-slate-900 ring-1 ring-inset ring-slate-300 hover:bg-slate-50'
                              }`}
                            >
                              {i + 1}
                            </button>
                          );
                        }
                        if (
                          (i === 1 && txCurrentPage > 3) ||
                          (i === txTotalPages - 2 && txCurrentPage < txTotalPages - 2)
                        ) {
                          return (
                            <span
                              key={i}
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
                        onClick={() => setTxCurrentPage((p) => Math.min(txTotalPages, p + 1))}
                        disabled={txCurrentPage === txTotalPages}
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
          </FilterScopeFrame>
        );

      case 'categories':
        return (
          <DataTable
            storageKey="manvik-inv-categories"
            rows={categories}
            rowKey={(cat) => cat.id}
            onOpen={(cat) => handleOpenCatalogModal('category', cat, true)}
            columns={[
              {
                key: 'name',
                label: 'Categoría',
                defaultWidth: 360,
                render: (cat) => (
                  <div className="flex items-center gap-2">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/40">
                      <Tags size={15} />
                    </span>
                    <span className="truncate font-semibold text-slate-900 dark:text-slate-100">{cat.name}</span>
                  </div>
                ),
              },
              {
                key: 'code',
                label: 'Código',
                defaultWidth: 180,
                render: (cat) => <span className="font-mono text-[10px] text-slate-500">{cat.internal_id}</span>,
              },
              {
                key: 'actions',
                label: 'Acciones',
                defaultWidth: 100,
                align: 'right',
                hideable: false,
                render: (cat) =>
                  canManage ? (
                    <button
                      type="button"
                      onClick={(event) => { event.stopPropagation(); handleOpenCatalogModal('category', cat, false); }}
                      className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-emerald-50 hover:text-emerald-600"
                      title="Editar"
                    >
                      <Edit2 size={15} />
                    </button>
                  ) : null,
              },
            ]}
            renderCard={(cat) => (
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/40">
                    <Tags size={18} />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-slate-900 dark:text-slate-100">{cat.name}</p>
                    <p className="truncate font-mono text-[11px] text-slate-500">{cat.internal_id}</p>
                  </div>
                </div>
                {canManage && (
                  <button
                    type="button"
                    onClick={(event) => { event.stopPropagation(); handleOpenCatalogModal('category', cat, false); }}
                    className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-emerald-50 hover:text-emerald-600"
                    title="Editar"
                  >
                    <Edit2 size={15} />
                  </button>
                )}
              </div>
            )}
            emptyMessage="No hay categorías registradas."
          />
        );

      case 'locations':
        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setLocationSelectionMode((v) => !v);
                  setSelectedLocationIds(new Set());
                }}
                className={`flex items-center gap-2 px-3 py-2 text-sm font-medium rounded-xl border transition-colors ${
                  locationSelectionMode
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-white text-slate-600 border-slate-200'
                }`}
              >
                <Printer size={16} />
                {locationSelectionMode ? 'Cancelar selección' : 'QR masivo'}
              </button>
              {locationSelectionMode && (
                <>
                  <button
                    type="button"
                    onClick={() => setSelectedLocationIds(new Set(filteredLocations.map((l) => l.id)))}
                    className="text-sm text-emerald-700 underline"
                  >
                    Seleccionar visibles ({filteredLocations.length})
                  </button>
                  <button
                    type="button"
                    disabled={selectedLocationIds.size === 0}
                    onClick={() => setBulkLocationPrintOpen(true)}
                    className="ml-auto flex items-center gap-2 px-3 py-1.5 text-sm font-medium bg-emerald-600 text-white rounded-lg disabled:opacity-50"
                  >
                    <Printer size={14} /> Imprimir ({selectedLocationIds.size})
                  </button>
                </>
              )}
            </div>
            <DataTable
              storageKey="manvik-inv-locations"
              rows={filteredLocations}
              rowKey={(loc) => loc.id}
              selectionMode={locationSelectionMode}
              selectedIds={selectedLocationIds}
              onToggleSelect={(id) =>
                setSelectedLocationIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
              onOpen={(loc) => handleOpenCatalogModal('location', loc, true)}
              columns={[
                {
                  key: 'name',
                  label: 'Ubicación',
                  defaultWidth: 360,
                  render: (loc) => (
                    <div className="flex items-center gap-2">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40">
                        <MapPin size={15} />
                      </span>
                      <span className="truncate font-semibold text-slate-900 dark:text-slate-100">{loc.name}</span>
                    </div>
                  ),
                },
                {
                  key: 'code',
                  label: 'Código',
                  defaultWidth: 180,
                  render: (loc) => <span className="font-mono text-[10px] text-slate-500">{loc.internal_id}</span>,
                },
                {
                  key: 'actions',
                  label: 'Acciones',
                  defaultWidth: 110,
                  align: 'right',
                  hideable: false,
                  render: (loc) => (
                    <div className="flex items-center justify-end gap-1" onClick={(event) => event.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => setQrLocation(loc)}
                        className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-indigo-50 hover:text-indigo-600"
                        title="Ver / Imprimir QR"
                      >
                        <QrCode size={15} />
                      </button>
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => handleOpenCatalogModal('location', loc, false)}
                          className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-emerald-50 hover:text-emerald-600"
                          title="Editar"
                        >
                          <Edit2 size={15} />
                        </button>
                      )}
                    </div>
                  ),
                },
              ]}
              renderCard={(loc) => (
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40">
                      <MapPin size={18} />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900 dark:text-slate-100">{loc.name}</p>
                      <p className="truncate font-mono text-[11px] text-slate-500">{loc.internal_id}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1" onClick={(event) => event.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => setQrLocation(loc)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-indigo-50 hover:text-indigo-600"
                      title="Ver / Imprimir QR"
                    >
                      <QrCode size={15} />
                    </button>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => handleOpenCatalogModal('location', loc, false)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-emerald-50 hover:text-emerald-600"
                        title="Editar"
                      >
                        <Edit2 size={15} />
                      </button>
                    )}
                  </div>
                </div>
              )}
              emptyMessage="No se encontraron ubicaciones."
            />
          </div>
        );

      case 'vendors':
        return (
          <DataTable
            storageKey="manvik-inv-vendors"
            rows={vendors}
            rowKey={(vendor) => vendor.id}
            onOpen={(vendor) => handleOpenCatalogModal('vendor', vendor, true)}
            columns={[
              {
                key: 'name',
                label: 'Proveedor',
                defaultWidth: 320,
                render: (vendor) => (
                  <div className="flex items-center gap-2">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-950/40">
                      <Building2 size={15} />
                    </span>
                    <span className="truncate font-semibold text-slate-900 dark:text-slate-100">{vendor.name}</span>
                  </div>
                ),
              },
              {
                key: 'code',
                label: 'Código',
                defaultWidth: 150,
                render: (vendor) => <span className="font-mono text-[10px] text-slate-500">{vendor.internal_id}</span>,
              },
              {
                key: 'phone',
                label: 'Teléfono',
                defaultWidth: 160,
                render: (vendor) => <span className="truncate text-slate-600 dark:text-slate-300">{vendor.phone || '—'}</span>,
              },
              {
                key: 'email',
                label: 'Correo',
                defaultWidth: 240,
                render: (vendor) => <span className="truncate text-slate-600 dark:text-slate-300">{vendor.email || '—'}</span>,
              },
              {
                key: 'status',
                label: 'Estado',
                defaultWidth: 110,
                align: 'center',
                render: (vendor) => (
                  <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                    vendor.is_active
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                      : 'bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                  }`}>
                    {vendor.is_active ? 'Activo' : 'Inactivo'}
                  </span>
                ),
              },
              {
                key: 'actions',
                label: 'Acciones',
                defaultWidth: 100,
                align: 'right',
                hideable: false,
                render: (vendor) =>
                  canManage ? (
                    <button
                      type="button"
                      onClick={(event) => { event.stopPropagation(); handleOpenCatalogModal('vendor', vendor, false); }}
                      className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-indigo-50 hover:text-indigo-600"
                      title="Editar"
                    >
                      <Edit2 size={15} />
                    </button>
                  ) : null,
              },
            ]}
            renderCard={(vendor) => (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  {vendor.logo_url ? (
                    <img src={mediaUrl(vendor.logo_url)} alt={vendor.name} className="h-9 w-9 shrink-0 rounded-lg border border-slate-200 object-contain p-0.5" />
                  ) : (
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-500 dark:bg-indigo-950/40">
                      <Building2 size={18} />
                    </span>
                  )}
                  <div className="min-w-0">
                    <p className="truncate font-bold text-slate-900 dark:text-slate-100">{vendor.name}</p>
                    <p className="truncate font-mono text-[11px] text-slate-500">{vendor.internal_id}</p>
                  </div>
                </div>
                <div className="space-y-0.5 text-xs text-slate-600 dark:text-slate-300">
                  {vendor.phone && <p className="truncate">Tel. {vendor.phone}</p>}
                  {vendor.email && <p className="truncate">{vendor.email}</p>}
                </div>
                {canManage && (
                  <div className="flex justify-end border-t border-slate-100 pt-2 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={(event) => { event.stopPropagation(); handleOpenCatalogModal('vendor', vendor, false); }}
                      className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-indigo-50 hover:text-indigo-600 dark:text-slate-300"
                    >
                      <Edit2 size={13} /> Editar
                    </button>
                  </div>
                )}
              </div>
            )}
            emptyMessage="No hay proveedores registrados."
          />
        );

      default:
        return null;
    }
  };

  const itemFilterCount =
    (showCriticalAssetOnly ? 1 : 0) + (itemStatus !== defaultItemStatus ? 1 : 0) + (itemCustomFilter ? 1 : 0);
  const clearItemFilters = () => {
    if (showCriticalAssetOnly) clearStockFilters();
    chooseItemStatus(defaultItemStatus);
    setItemCustomFilter(null);
  };
  const itemFilterControls = (
    <>
                <button
                  type="button"
                  onClick={() => (showCriticalAssetOnly ? clearStockFilters() : filterCriticalAssets())}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium border transition-colors ${
                    showCriticalAssetOnly
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100'
                  }`}
                  title="Mostrar solo refacciones asignadas a equipos críticos"
                >
                  <AlertTriangle size={14} />
                  {showCriticalAssetOnly
                    ? `Refacciones de equipos críticos (${itemsTotal})`
                    : 'Refacciones de equipos críticos'}
                </button>
                <div
                  role="radiogroup"
                  aria-label="Estado de los repuestos"
                  className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 p-0.5 text-sm font-medium dark:border-slate-700 dark:bg-slate-800"
                  title="Qué repuestos mostrar. El valor por defecto se cambia en Configuración → Características."
                >
                  {([
                    ['active', 'Activos'],
                    ['discontinued', 'Descontinuados'],
                    ['all', 'Todos'],
                  ] as Array<[ItemStatusFilter, string]>).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={itemStatus === value}
                      onClick={() => (value === 'discontinued' ? filterDiscontinued() : chooseItemStatus(value))}
                      className={`inline-flex items-center gap-1 rounded-full px-3 py-1 transition-colors ${
                        itemStatus === value
                          ? value === 'discontinued'
                            ? 'bg-slate-700 text-white'
                            : 'bg-white text-emerald-700 shadow-sm dark:bg-slate-900 dark:text-emerald-300'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                      }`}
                    >
                      {value === 'discontinued' && <Ban size={13} />}
                      {label}
                      {itemStatus === value && value === 'discontinued' ? ` (${itemsTotal})` : ''}
                    </button>
                  ))}
                </div>
                <CustomFieldFilter entity="ITEM" value={itemCustomFilter} onChange={setItemCustomFilter} />
    </>
  );

  return (
    <div className="space-y-4 md:space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <MobileFilterSheet open={isMobile && itemFiltersOpen} onClose={() => setItemFiltersOpen(false)} onClear={clearItemFilters} canClear={itemFilterCount > 0}>
        {itemFilterControls}
      </MobileFilterSheet>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">Inventario</h1>
            {!isLoading && (inventorySummary?.total_items ?? 0) > 0 && (
              <div className="flex flex-wrap gap-2 mt-1 sm:mt-0">
                <span className="bg-blue-50 text-blue-700 text-xs sm:text-sm font-semibold px-2.5 py-1 rounded-full border border-blue-100 flex items-center gap-1.5 shadow-sm dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900">
                  <Package size={14} /> {inventorySummary?.total_items} Únicos
                </span>
                {inventorySummary?.total_value != null && (
                  <span className="bg-emerald-50 text-emerald-700 text-xs sm:text-sm font-semibold px-2.5 py-1 rounded-full border border-emerald-100 flex items-center gap-1.5 shadow-sm dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900">
                    <DollarSign size={14} /> {formatCurrency(inventorySummary.total_value)} en inventario
                  </span>
                )}
              </div>
            )}
          </div>
          <p className="hidden md:flex text-slate-500 dark:text-slate-300 mt-2 flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
              <span className="text-slate-400 dark:text-slate-500">{activeTabInfo.icon}</span>
              {activeTabInfo.label}
            </span>
            <span>Gestiona repuestos, movimientos y catálogos.</span>
          </p>

          {/* Selector de sección para móvil: la barra lateral está oculta */}
          <div className="mt-3 grid grid-cols-3 gap-1.5 md:hidden">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => changeTab(tab.id as 'items' | 'transactions' | 'categories' | 'locations' | 'vendors')}
                aria-current={activeTab === tab.id ? 'page' : undefined}
                className={`inline-flex min-w-0 items-center justify-center gap-1 rounded-xl border px-1.5 py-2 text-xs font-semibold transition-colors [&>svg]:h-4 [&>svg]:w-4 [&>svg]:shrink-0 ${
                  activeTab === tab.id
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {tab.icon}
                <span className="truncate">{tab.label}</span>
              </button>
            ))}
          </div>
          {relatedModules.length > 0 && (
            <nav aria-label="Más de Inventario" className="mt-2 grid grid-cols-2 gap-1.5 md:hidden">
              {relatedModules.map((m) => (
                <Link
                  key={m.to}
                  to={m.to}
                  className="flex min-h-[2.75rem] items-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 transition-colors hover:border-emerald-300 hover:text-emerald-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <span className="shrink-0 text-emerald-600 dark:text-emerald-400">{m.icon}</span>
                  <span className="min-w-0 flex-1 truncate">{m.label}</span>
                  <ChevronRight size={14} className="shrink-0 text-slate-400" />
                </Link>
              ))}
            </nav>
          )}
        </div>

        <div
          className={
            activeTab === 'items'
              ? 'flex items-stretch gap-2 w-full sm:w-auto'
              : 'flex items-center gap-2 w-full sm:w-auto'
          }
        >
          {activeTab === 'items' && canManage && (
            <button
              type="button"
              onClick={() => handleOpenItemModal()}
              className="inline-flex h-11 flex-1 sm:flex-none sm:w-auto sm:min-w-[10.5rem] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-sm font-semibold text-white shadow-sm shadow-emerald-600/20 transition-colors hover:bg-emerald-700"
            >
              <Plus size={16} className="shrink-0" />
              <span className="truncate">
                <span className="sm:hidden">Nuevo</span>
                <span className="hidden sm:inline">Nuevo Repuesto</span>
              </span>
            </button>
          )}
          {activeTab === 'items' && (
            <>
              <div className="relative inline-flex h-11 shrink-0 sm:w-auto sm:min-w-[10.5rem] items-center">
                <button
                  type="button"
                  onClick={handleExportItemsExcel}
                  title="Exportar a Excel"
                  aria-label="Excel"
                  className="inline-flex h-11 w-11 sm:w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 shadow-sm transition-colors hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <Download size={16} className="shrink-0" />
                  <span className="hidden sm:inline">Excel</span>
                </button>
                <span className="absolute -right-1 -top-1 z-10 hidden sm:block">
                  <InfoTip text="Exporta a Excel (.xlsx) los repuestos según el filtro y orden actuales." label="Ayuda: Excel" />
                </span>
              </div>
              <button
                type="button"
                onClick={() => handleOpenTransactionModal()}
                className="inline-flex h-11 flex-1 sm:flex-none sm:w-auto sm:min-w-[10.5rem] items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 text-sm font-semibold text-white shadow-sm shadow-blue-600/20 transition-colors hover:bg-blue-700"
              >
                <ArrowRightLeft size={16} className="shrink-0" />
                <span className="truncate">
                  <span className="sm:hidden">Movimiento</span>
                  <span className="hidden sm:inline">Registrar Movimiento</span>
                </span>
              </button>
            </>
          )}
          {(activeTab === 'categories' || activeTab === 'locations' || activeTab === 'vendors') && canManage && (
            <button
              type="button"
              onClick={() => handleOpenCatalogModal(activeTab === 'categories' ? 'category' : activeTab === 'vendors' ? 'vendor' : 'location')}
              className="inline-flex h-11 w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white shadow-sm shadow-emerald-600/20 transition-colors hover:bg-emerald-700"
            >
              <Plus size={16} className="shrink-0" /> {activeTab === 'vendors' ? 'Nuevo proveedor' : activeTab === 'categories' ? 'Nueva categoría' : 'Nueva ubicación'}
            </button>
          )}
        </div>
      </div>

      {/* Stock bajo: franja propia debajo del encabezado (no pelea con los botones) */}
      {!isLoading && activeTab === 'items' && lowStockCount > 0 && (
        <div className="rounded-2xl border border-orange-200 bg-orange-50/80 dark:border-orange-900/60 dark:bg-orange-950/30">
          <div className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:gap-3 sm:px-4 sm:py-3">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <button
                type="button"
                onClick={filterCriticalStock}
                className="flex min-w-0 flex-1 items-center gap-3 text-left rounded-xl px-1 py-0.5 -mx-1 hover:bg-orange-100/70 dark:hover:bg-orange-900/30 transition-colors"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white dark:bg-slate-900 border border-orange-200 dark:border-orange-800 shadow-sm">
                  <AlertCircle className="h-5 w-5 text-orange-500" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-sm font-bold text-orange-700 dark:text-orange-300">Stock bajo</span>
                    <span className="inline-flex items-center rounded-full bg-orange-500 px-2 py-0.5 text-xs font-black text-white tabular-nums">
                      {lowStockCount}
                    </span>
                    <span className="relative flex h-2 w-2 shrink-0" aria-hidden>
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-orange-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-orange-500"></span>
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-orange-600/80 dark:text-orange-300/80 leading-snug">
                    Toca para filtrar · Artículos al mínimo o inferior
                  </p>
                </div>
              </button>
              <InfoTip
                text="Artículos con stock al mínimo o inferior. Toca la franja para filtrar la lista."
                label="Ayuda: Stock bajo"
              />
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:shrink-0">
              {criticalNoVendorTotal > 0 && (
                <div className="inline-flex w-full sm:w-auto items-center gap-1">
                  <button
                    type="button"
                    onClick={filterCriticalWithoutVendor}
                    className="inline-flex h-10 w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 text-sm font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
                  >
                    {criticalNoVendorTotal} sin proveedor
                  </button>
                  <InfoTip text="Muestra solo ítems en stock bajo que aún no tienen proveedor asignado." label="Ayuda: sin proveedor" />
                </div>
              )}
              {canManagePurchases && (
                <div className="inline-flex w-full sm:w-auto items-center gap-1">
                  <button
                    type="button"
                    onClick={handleCreateDraftPurchaseOrders}
                    className="inline-flex h-10 w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl bg-orange-500 px-4 text-sm font-semibold text-white shadow-sm hover:bg-orange-600 disabled:opacity-60"
                  >
                    <ShoppingCart size={16} />
                    <span className="sm:hidden">Borrador OC</span>
                    <span className="hidden sm:inline">Crear borrador OC desde stock bajo</span>
                  </button>
                  <InfoTip text="Crea borradores de Orden de Compra (uno por proveedor) con la cantidad faltante para llegar al mínimo. Omite ítems sin proveedor o que ya estén en una OC abierta." label="Ayuda: borrador OC" />
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="min-w-0">
          {activeTab === 'items' && (
            <div className="mb-3 space-y-2">
              <div className="flex flex-row gap-2 md:gap-4">
                <div className="flex-1 min-w-0 bg-white p-1 md:p-2 rounded-2xl shadow-sm border border-slate-200 flex items-center">
                  <div className="pl-3 pr-2 text-slate-400">
                    <Search size={20} />
                  </div>
                  <input
                    type="text"
                    placeholder="Buscar en repuestos..."
                    className="w-full bg-transparent border-none focus:ring-0 text-slate-700 placeholder-slate-400 px-2 py-1 text-sm outline-none"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                  />
                  {canUseScanner && (
                    <button
                      onClick={() => setIsScannerOpen(true)}
                      className="inline-flex min-h-11 min-w-11 items-center justify-center p-2.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-xl transition-colors"
                      title="Escanear QR para buscar"
                    >
                      <QrCode size={20} />
                    </button>
                  )}
                </div>
                {isMobile && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setItemSelectionMode((value) => !value);
                        setSelectedItemIds(new Set());
                      }}
                      title={itemSelectionMode ? 'Cancelar selección' : 'QR masivo'}
                      aria-label={itemSelectionMode ? 'Cancelar selección' : 'QR masivo'}
                      className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${
                        itemSelectionMode
                          ? 'border-emerald-300 bg-emerald-600 text-white'
                          : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                      }`}
                    >
                      <Printer size={17} />
                    </button>
                    <MobileFiltersButton count={itemFilterCount} open={itemFiltersOpen} onClick={() => setItemFiltersOpen(true)} showLabel={false} />
                  </>
                )}
              </div>
              <div className="hidden md:flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setItemSelectionMode((value) => !value);
                    setSelectedItemIds(new Set());
                  }}
                  title="Selecciona repuestos para imprimir sus etiquetas QR"
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${
                    itemSelectionMode
                      ? 'border-emerald-300 bg-emerald-600 text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  <Printer size={14} />
                  {itemSelectionMode ? 'Cancelar selección' : 'QR masivo'}
                </button>
                {itemFilterControls}
              </div>
              {(showLowStockOnly || showNoVendorOnly) && (
                <div className="flex flex-wrap items-center gap-2">
                  {showLowStockOnly && !showNoVendorOnly && (
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-orange-50 border border-orange-200 text-orange-700 text-sm font-medium">
                      <AlertCircle size={14} />
                      Mostrando solo stock bajo ({itemsTotal})
                      <button
                        type="button"
                        onClick={clearStockFilters}
                        className="p-0.5 rounded-full hover:bg-orange-100"
                        title="Quitar filtro"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  )}
                  {criticalNoVendorTotal > 0 && !showNoVendorOnly && (
                    <button
                      type="button"
                      onClick={filterCriticalWithoutVendor}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-sm font-medium hover:bg-amber-100 hover:border-amber-300 transition-colors"
                      title="Filtrar solo críticos sin proveedor"
                    >
                      {criticalNoVendorTotal} sin proveedor — clic para asignarles proveedor
                    </button>
                  )}
                  {showNoVendorOnly && (
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-amber-50 border border-amber-300 text-amber-900 text-sm font-medium shadow-sm">
                      <AlertCircle size={14} className="text-amber-600" />
                      Críticos sin proveedor ({itemsTotal}) — edita cada uno y asígnalo
                      <button
                        type="button"
                        onClick={clearStockFilters}
                        className="p-0.5 rounded-full hover:bg-amber-100"
                        title="Quitar filtro"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'locations' && (
            <div className="mb-6 bg-white p-2 rounded-2xl shadow-sm border border-slate-200 flex items-center">
              <div className="pl-3 pr-2 text-slate-400">
                <Search size={20} />
              </div>
              <input
                type="text"
                placeholder="Buscar en ubicaciones..."
                className="w-full bg-transparent border-none focus:ring-0 text-slate-700 placeholder-slate-400 px-2 py-1 text-sm outline-none"
                value={locationSearchTerm}
                onChange={(e) => setLocationSearchTerm(e.target.value)}
              />
              {canUseScanner && (
                <button
                  onClick={() => setIsScannerOpen(true)}
                  className="inline-flex min-h-11 min-w-11 items-center justify-center p-2.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-xl transition-colors"
                  title="Escanear QR de una ubicación"
                >
                  <QrCode size={20} />
                </button>
              )}
            </div>
          )}

          {renderContent()}
      </div>

      {lowStockDraftOpen && (
        <LowStockDraftModal
          onClose={() => setLowStockDraftOpen(false)}
          onGoToPurchaseOrders={() => {
            setLowStockDraftOpen(false);
            navigate('/purchase-orders');
          }}
        />
      )}

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          title={ctxMenu.item.name}
          onClose={() => setCtxMenu(null)}
          actions={[
            { key: 'copy-name', label: 'Copiar nombre', icon: <Copy size={15} />, onClick: () => void copyItemText(ctxMenu.item.name, 'Nombre') },
            { key: 'copy-code', label: 'Copiar código', icon: <Copy size={15} />, onClick: () => void copyItemText(ctxMenu.item.internal_code, 'Código') },
            ...(canManage ? [{ key: 'edit', label: 'Editar', icon: <Edit2 size={15} />, onClick: () => handleOpenItemModal(ctxMenu.item, { edit: true }) }] : []),
            ...(canWriteOps ? [{ key: 'move', label: 'Registrar movimiento', icon: <ArrowRightLeft size={15} />, onClick: () => handleOpenTransactionModal(ctxMenu.item.id) }] : []),
            ...(canManage ? [{ key: 'qr', label: 'Imprimir QR', icon: <QrCode size={15} />, onClick: () => setQrItem(ctxMenu.item) }] : []),
            ...(canDeleteItems ? [{ key: 'delete', label: 'Eliminar', icon: <Trash2 size={15} />, danger: true, onClick: () => handleDeleteItem(ctxMenu.item) }] : []),
          ]}
        />
      )}

      {txCtxMenu && (
        <ContextMenu
          x={txCtxMenu.x}
          y={txCtxMenu.y}
          title={`${txCtxMenu.tx.item?.name || 'Repuesto'} · ${txCtxMenu.tx.amount > 0 ? '+' : ''}${txCtxMenu.tx.amount}`}
          onClose={() => setTxCtxMenu(null)}
          actions={[
            ...(canDeleteMovements
              ? [{ key: 'delete', label: 'Eliminar movimiento', icon: <Trash2 size={15} />, danger: true, onClick: () => handleDeleteTransaction(txCtxMenu.tx) }]
              : []),
          ]}
        />
      )}

      <ItemModal 
        isOpen={isItemModalOpen} 
        onClose={() => setIsItemModalOpen(false)} 
        onSaved={() => refreshInventory(true)}
        variant="drawer"
        item={selectedItem}
        categories={categories}
        locations={locations}
        vendors={vendors}
        readOnly={isItemReadOnly}
        onRequestEdit={canManage && selectedItem ? () => setIsItemReadOnly(false) : undefined}
        // OUT permitido a todos en Inventario; IN solo con REGISTER_INVENTORY_ENTRIES (TransactionModal).
        // No atar a MANAGE_INVENTORY: Técnico/Gestionador deben ver «Registrar movimiento» en el detalle.
        onQuickTransaction={canWriteOps ? handleOpenTransactionModal : undefined}
        itemList={selectedItem ? paginatedItems : undefined}
        onNavigateItem={setSelectedItem}
        navigationPaused={isTransactionModalOpen}
      />
      
      <TransactionModal
        isOpen={isTransactionModalOpen}
        onClose={() => setIsTransactionModalOpen(false)}
        onSaved={() => refreshInventory(true)}
        items={pickerItems.length > 0 ? pickerItems : items}
        defaultItemId={preselectedTransactionItemId}
      />

      <TransactionDetailModal
        variant="drawer"
        isOpen={isTransactionDetailModalOpen}
        onClose={() => setIsTransactionDetailModalOpen(false)}
        transaction={selectedTransaction}
      />

      <CatalogModal
        variant="drawer"
        isOpen={isCatalogModalOpen}
        onClose={() => setIsCatalogModalOpen(false)}
        type={catalogType}
        item={selectedCatalogItem}
        onSaved={() => refreshInventory(true)}
        readOnly={isCatalogReadOnly}
        allItems={pickerItems}
        onSelectItem={(selected) => {
          setIsCatalogModalOpen(false);
          handleOpenItemModal(selected);
        }}
      />

      <QRDisplayModal
        isOpen={!!qrItem}
        onClose={() => setQrItem(null)}
        title={qrItem?.name || ''}
        subtitle={qrItem?.internal_code || ''}
        value={qrItem ? formatItemQr(qrItem.id) : ''}
      />

      <QRDisplayModal
        isOpen={!!qrLocation}
        onClose={() => setQrLocation(null)}
        title={qrLocation?.name || ''}
        subtitle={qrLocation?.internal_id || ''}
        value={qrLocation ? formatLocationQr(qrLocation.id) : ''}
      />

      <BulkQRPrintModal
        isOpen={bulkItemPrintOpen}
        onClose={() => setBulkItemPrintOpen(false)}
        sheetTitle="Etiquetas QR de Repuestos"
        items={paginatedItems
          .filter((item) => selectedItemIds.has(item.id))
          .map((item) => ({
            id: item.id,
            title: item.name,
            subtitle: item.internal_code,
            value: formatItemQr(item.id),
          }))}
      />

      <BulkQRPrintModal
        isOpen={bulkLocationPrintOpen}
        onClose={() => setBulkLocationPrintOpen(false)}
        sheetTitle="Etiquetas QR de Ubicaciones"
        items={locations
          .filter((l) => selectedLocationIds.has(l.id))
          .map((l) => ({
            id: l.id,
            title: l.name,
            subtitle: l.internal_id,
            value: formatLocationQr(l.id),
          }))}
      />

      <QRScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScan={handleScan}
      />
    </div>
  );
};
