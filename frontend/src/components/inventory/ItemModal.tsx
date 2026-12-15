import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useBackToClose } from '../../hooks/useBackToClose';
import { X, Save, Upload, ArrowRightLeft, ChevronLeft, ChevronRight, Loader2, Edit2, Trash2 } from 'lucide-react';
import { createItem, updateItem, deleteItem, getTransactions } from '../../api/inventory';
import { getUoms } from '../../api/settings';
import type { UnitOfMeasure } from '../../api/settings';
import { ImageSearchModal } from '../inventory/ImageSearchModal';
import { ItemAssetsTab } from '../inventory/ItemAssetsTab';
import { ItemFilesTab } from '../inventory/ItemFilesTab';

import { CustomFieldsSection } from '../common/CustomFieldsSection';
import type { Item, ItemCategory, ItemLocation, Vendor, InventoryTransaction } from '../../api/inventory';
import { formatDateTime } from '../../utils/dateUtils';
import { qtyStep, isInvalidQty, type QtyMode } from '../../utils/qtyMode';
import { mediaUrl } from '../../utils/mediaUrl';
import { SearchableSelect } from '../ui/SearchableSelect';
import { useAuth } from '../../context/AuthContext';
import { ChangeHistoryPanel } from '../common/ChangeHistoryPanel';
import { notify, confirmAction } from '../../utils/feedback';
import { asApiError } from '../../utils/apiError';
import { CopyTextButton } from '../common/CopyTextButton';
import { useFieldConfig } from '../../api/fieldConfig';

type DateFilter = 'all' | 'this_week' | 'last_week' | 'this_month' | 'last_3_months';

const dateFilterToRange = (filter: DateFilter): { startDate?: string; endDate?: string } => {
  const now = new Date();
  if (filter === 'all') return {};
  if (filter === 'this_week') {
    const start = new Date(now);
    start.setDate(now.getDate() - now.getDay());
    start.setHours(0, 0, 0, 0);
    return { startDate: start.toISOString() };
  }
  if (filter === 'last_week') {
    const start = new Date(now);
    start.setDate(now.getDate() - now.getDay() - 7);
    start.setHours(0, 0, 0, 0);
    const end = new Date(now);
    end.setDate(now.getDate() - now.getDay() - 1);
    end.setHours(23, 59, 59, 999);
    return { startDate: start.toISOString(), endDate: end.toISOString() };
  }
  if (filter === 'this_month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    return { startDate: start.toISOString() };
  }
  if (filter === 'last_3_months') {
    const start = new Date(now.getFullYear(), now.getMonth() - 3, 1);
    return { startDate: start.toISOString() };
  }
  return {};
};

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSaved: () => void;
  item?: Item;
  categories: ItemCategory[];
  locations: ItemLocation[];
  vendors: Vendor[];
  transactions?: InventoryTransaction[];
  readOnly?: boolean;
  /** Si el detalle está en solo lectura, permite pasar a edición (Admin/Gestionador). */
  onRequestEdit?: () => void;
  onQuickTransaction?: (itemId: string) => void;
  /** Lista filtrada/ordenada de la tabla de Inventario (para ← →). */
  itemList?: Item[];
  onNavigateItem?: (item: Item) => void;
  /** Pausa ← → si hay otro modal encima (p. ej. movimiento). */
  navigationPaused?: boolean;
  /** 'drawer' abre el detalle como panel lateral; 'modal' centrado (por defecto). */
  variant?: 'modal' | 'drawer';
}

export const ItemModal = ({
  isOpen,
  onClose,
  onSaved,
  item,
  categories,
  locations,
  vendors,
  transactions,
  readOnly,
  onRequestEdit,
  onQuickTransaction,
  itemList,
  onNavigateItem,
  navigationPaused = false,
  variant = 'modal',
}: Props) => {
  const [closing, setClosing] = useState(false);

  const requestClose = () => {
    setClosing(true);
    window.setTimeout(() => { setClosing(false); onClose(); }, 180);
  };

  useEffect(() => { if (isOpen) setClosing(false); }, [isOpen]);

  const { hasPermission } = useAuth();
  // Campos propios que la empresa ocultó, renombró o hizo obligatorios (Configuración).
  const f = useFieldConfig('ITEM');
  const isDrawer = variant === 'drawer';
  const [tab, setTab] = useState<'detalle' | 'movimientos' | 'equipos' | 'archivos' | 'cambios'>('detalle');
  const canDeleteItems = hasPermission('DELETE_ITEMS');
  const canSeeHistory = hasPermission('MANAGE_INVENTORY');
  const [isDeleting, setIsDeleting] = useState(false);
  const [dateFilter, setDateFilter] = useState<DateFilter>('all');
  const [itemTransactions, setItemTransactions] = useState<InventoryTransaction[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyPage, setHistoryPage] = useState(1);
  const HISTORY_PER_PAGE = 20;
  const [formData, setFormData] = useState({
    internal_code: '',
    name: '',
    description: '',
    category_id: '',
    vendor_id: '',
    location_id: '',
    purchase_cost: '',
    stock: '0',
    minimum_inventory: '',
    is_active: true,
    uom: 'PIEZAS',
    qty_mode: 'INTEGER' as QtyMode,
  });
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isImageSearchModalOpen, setIsImageSearchModalOpen] = useState(false);
  const [uoms, setUoms] = useState<UnitOfMeasure[]>([]);

  // Esc cierra el panel, pero no mientras la búsqueda de imágenes (modal encima) está abierta:
  // de lo contrario se cerraba también la edición y se perdía lo capturado.
  // Solo con la ventana abierta: está montada siempre y, si no, se quedaba con la tecla Escape
  // aunque estuviera cerrada (Escape no cerraba la ventana de abajo, p. ej. el detalle del activo).
  useEscapeKey(requestClose, isOpen && !closing && !isImageSearchModalOpen);
  useBackToClose(requestClose, isOpen);

  useEffect(() => {
    getUoms().then(setUoms).catch(console.error);
  }, []);

  /** Al cambiar de repuesto (o abrir/cerrar) volvemos a la pestaña de detalle. */
  useEffect(() => {
    setTab('detalle');
  }, [item?.id, isOpen]);

  const navIndex = useMemo(() => {
    if (!item || !itemList?.length) return -1;
    return itemList.findIndex((i) => i.id === item.id);
  }, [item, itemList]);

  const canNavigate = Boolean(
    item &&
      onNavigateItem &&
      itemList &&
      itemList.length > 1 &&
      navIndex >= 0 &&
      !navigationPaused &&
      !isImageSearchModalOpen
  );
  const hasPrev = canNavigate && navIndex > 0;
  const hasNext = canNavigate && navIndex < (itemList?.length ?? 0) - 1;

  const goPrev = useCallback(() => {
    if (!hasPrev || !itemList || !onNavigateItem) return;
    onNavigateItem(itemList[navIndex - 1]);
  }, [hasPrev, itemList, navIndex, onNavigateItem]);

  const goNext = useCallback(() => {
    if (!hasNext || !itemList || !onNavigateItem) return;
    onNavigateItem(itemList[navIndex + 1]);
  }, [hasNext, itemList, navIndex, onNavigateItem]);

  useEffect(() => {
    if (!isOpen || !canNavigate) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      e.preventDefault();
      if (e.key === 'ArrowLeft') goPrev();
      else goNext();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, canNavigate, goPrev, goNext]);

  // Carga historial por itemId (prop transactions solo como fallback)
  useEffect(() => {
    if (!isOpen || !item?.id) {
      setItemTransactions([]);
      setHistoryPage(1);
      return;
    }
    let cancelled = false;
    const range = dateFilterToRange(dateFilter);
    setHistoryLoading(true);
    setHistoryPage(1);
    getTransactions({ itemId: item.id, ...range })
      .then((data) => {
        if (!cancelled) setItemTransactions(data);
      })
      .catch(() => {
        if (cancelled) return;
        const fallback = (transactions || []).filter((tx) => tx.item_id === item.id);
        setItemTransactions(fallback);
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // transactions solo fallback en catch; no re-disparar por referencia del padre
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, item?.id, dateFilter]);

  const filteredTransactions = useMemo(() => {
    return [...itemTransactions].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  }, [itemTransactions]);

  const historyTotalPages = Math.max(1, Math.ceil(filteredTransactions.length / HISTORY_PER_PAGE));
  const paginatedHistory = useMemo(() => {
    const start = (historyPage - 1) * HISTORY_PER_PAGE;
    return filteredTransactions.slice(start, start + HISTORY_PER_PAGE);
  }, [filteredTransactions, historyPage]);

  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (item) {
      setFormData({
        internal_code: item.internal_code || '',
        name: item.name,
        description: item.description || '',
        category_id: item.category_id || '',
        location_id: item.location_id || '',
        vendor_id: item.vendor_id || '',
        purchase_cost: item.purchase_cost?.toString() || '0',
        stock: item.stock?.toString() || '0',
        minimum_inventory: item.minimum_inventory?.toString() || '0',
        uom: item.uom || 'PIEZAS',
        qty_mode: (item.qty_mode === 'DECIMAL' ? 'DECIMAL' : 'INTEGER') as QtyMode,
        is_active: item.is_active,
      });
      setImagePreview(item.image_url ? mediaUrl(item.image_url) : null);
      setDateFilter('all');
    } else {
      setFormData({
        internal_code: '',
        name: '',
        description: '',
        category_id: '',
        vendor_id: '',
        location_id: '',
        purchase_cost: '',
        stock: '0',
        minimum_inventory: '',
        is_active: true,
        uom: 'PIEZAS',
        qty_mode: 'INTEGER',
      });
      setImagePreview(null);
    }
    setImageFile(null);
    setError(null);
  }, [item, isOpen]);

  if (!isOpen) return null;

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setImageFile(file);
      setImagePreview(URL.createObjectURL(file));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setError(null);

    try {
      if (Number(formData.minimum_inventory) <= 0) {
        setError('El stock mínimo debe ser mayor a 0');
        setIsSubmitting(false);
        return;
      }

      const requiredChecks: Array<[string, string, boolean]> = [
        ['description', 'Descripción', !!formData.description.trim()],
        ['category', 'Categoría', !!formData.category_id],
        ['location', 'Ubicación', !!formData.location_id],
        ['vendor', 'Proveedor', !!formData.vendor_id],
        ['cost', 'Costo', formData.purchase_cost !== '' && formData.purchase_cost !== null],
      ];
      const missing = requiredChecks.find(([key, , filled]) => f.required(key) && !filled);
      if (missing) {
        setError(`El campo «${f.label(missing[0], missing[1])}» es obligatorio`);
        setIsSubmitting(false);
        return;
      }

      const minErr = isInvalidQty(formData.minimum_inventory, formData.qty_mode, { allowZero: true });
      if (minErr) {
        setError(`Stock mínimo: ${minErr}`);
        setIsSubmitting(false);
        return;
      }
      if (!item) {
        const stockErr = isInvalidQty(formData.stock || '0', formData.qty_mode, { allowZero: true });
        if (stockErr) {
          setError(`Stock inicial: ${stockErr}`);
          setIsSubmitting(false);
          return;
        }
      }

      if (!item && Number(formData.stock) < 0) {
        setError('El stock inicial no puede ser negativo');
        setIsSubmitting(false);
        return;
      }

      const data = new FormData();
      Object.entries(formData).forEach(([key, value]) => {
        // En edición no enviar stock: el backend lo ignora; evita confusión / manipulación.
        if (item && key === 'stock') return;
        data.append(key, value.toString());
      });

      if (imageFile) {
        data.append('image', imageFile);
      }

      if (item) {
        await updateItem(item.id, data);
      } else {
        await createItem(data);
      }

      onSaved();
      onClose();
    } catch (caught) {
      const err = asApiError(caught);
      setError(err.response?.data?.error || 'Error al guardar el repuesto');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!item) return;
    const ok = (await confirmAction(
      `¿Eliminar permanentemente «${item.name}»?\n\nEsta acción no se puede deshacer.`
    ));
    if (!ok) return;
    setIsDeleting(true);
    try {
      await deleteItem(item.id);
      onSaved();
      onClose();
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
          onSaved();
          onClose();
        } catch (caught) {
          const err2 = asApiError(caught);
          notify(err2.response?.data?.error || 'No se pudo eliminar el repuesto.');
        }
        return;
      }
      notify(data?.error || 'No se pudo eliminar el repuesto.');
    } finally {
      setIsDeleting(false);
    }
  };

  /** Acciones del repuesto: en el modal van en el encabezado; en el panel, bajo el título. */
  const actionButtons = item ? (
    <>
      {onQuickTransaction && (
        <button
          type="button"
          onClick={() => onQuickTransaction(item.id)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-orange-500 px-3 py-2 text-xs font-bold text-white shadow-sm shadow-orange-500/30 transition-colors hover:bg-orange-600 active:bg-orange-700 focus:outline-none focus:ring-2 focus:ring-orange-400 focus:ring-offset-1 sm:text-sm dark:focus:ring-offset-slate-900"
          title="Registrar entrada o salida de inventario"
        >
          <ArrowRightLeft size={16} className="shrink-0" />
          <span>Registrar movimiento</span>
        </button>
      )}
      {readOnly && onRequestEdit && (
        <button
          type="button"
          onClick={onRequestEdit}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700 transition-colors hover:bg-blue-100 focus:outline-none focus:ring-2 focus:ring-blue-400 focus:ring-offset-1 sm:text-sm dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-200 dark:hover:bg-blue-900/50 dark:focus:ring-offset-slate-900"
          title="Editar ficha del repuesto"
        >
          <Edit2 size={16} className="shrink-0" />
          <span>Editar</span>
        </button>
      )}
      {canDeleteItems && (
        <button
          type="button"
          onClick={handleDelete}
          disabled={isDeleting}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-600 transition-colors hover:bg-red-100 focus:outline-none focus:ring-2 focus:ring-red-400 focus:ring-offset-1 disabled:opacity-50 sm:text-sm dark:border-red-800 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-900/50 dark:focus:ring-offset-slate-900"
          title="Eliminar repuesto permanentemente"
        >
          {isDeleting ? <Loader2 size={16} className="shrink-0 animate-spin" /> : <Trash2 size={16} className="shrink-0" />}
          <span>Eliminar</span>
        </button>
      )}
    </>
  ) : null;

  return (
    <div
      className={
        isDrawer
          ? 'fixed inset-0 z-[60] flex justify-end bg-slate-900/40 backdrop-blur-[2px]'
          : 'fixed inset-0 bg-slate-900/60 flex items-center justify-center p-4 z-[60] backdrop-blur-sm'
      }
      onClick={
        isDrawer
          ? (event) => {
              // Cerrar solo al pulsar el fondo, no al interactuar con contenido
              // anidado (p. ej. la búsqueda de imágenes), que antes cerraba la edición.
              if (event.target === event.currentTarget) requestClose();
            }
          : undefined
      }
    >
      <div
        onClick={isDrawer ? (event) => event.stopPropagation() : undefined}
        className={
          isDrawer
            ? `flex h-full w-full max-w-2xl flex-col overflow-hidden bg-white shadow-2xl dark:bg-slate-900 sm:border-l sm:border-slate-200 sm:rounded-l-2xl dark:sm:border-slate-800 ${closing ? 'animate-slide-out-right' : 'animate-in slide-in-from-right duration-300'}`
            : 'bg-white dark:bg-slate-900 rounded-2xl shadow-xl w-full max-w-4xl max-h-[95vh] flex flex-col overflow-hidden'
        }
      >
        <div className={`px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex gap-3 bg-slate-50/50 dark:bg-slate-900/50 shrink-0 items-center ${isDrawer ? '' : 'justify-between'}`}>
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <h2
              className="line-clamp-2 min-w-0 break-words text-xl font-bold leading-snug text-slate-900 dark:text-slate-100"
              title={item ? item.name : undefined}
            >
              {item ? item.name : 'Nuevo Repuesto'}
            </h2>
            {item && <CopyTextButton text={item.name} what="nombre" size={16} />}
            {item && (
              <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                {item.internal_code}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {!isDrawer && actionButtons}
            {canNavigate && (
              <>
                <button
                  type="button"
                  onClick={goPrev}
                  disabled={!hasPrev}
                  title="Anterior (←)"
                  aria-label="Repuesto anterior"
                  className="p-2 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-full transition-colors disabled:opacity-30 disabled:pointer-events-none"
                >
                  <ChevronLeft size={20} />
                </button>
                <span className="text-xs tabular-nums text-slate-400 dark:text-slate-500 px-0.5 min-w-[3.5rem] text-center">
                  {navIndex + 1}/{itemList!.length}
                </span>
                <button
                  type="button"
                  onClick={goNext}
                  disabled={!hasNext}
                  title="Siguiente (→)"
                  aria-label="Repuesto siguiente"
                  className="p-2 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-full transition-colors disabled:opacity-30 disabled:pointer-events-none"
                >
                  <ChevronRight size={20} />
                </button>
              </>
            )}
            <button onClick={onClose} className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 dark:bg-slate-800 rounded-full transition-colors">
              <X size={20} />
            </button>
          </div>
        </div>

        {isDrawer && actionButtons && (
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-slate-100 px-4 py-2 dark:border-slate-800">
            {actionButtons}
          </div>
        )}

        {isDrawer && item && (
          <div className="flex shrink-0 gap-1 border-b border-slate-100 px-3 dark:border-slate-800">
            {([
              ['detalle', 'Detalle'],
              ['movimientos', 'Movimientos'],
              ['equipos', 'Equipos'],
              ['archivos', 'Archivos'],
              ...(canSeeHistory ? ([['cambios', 'Cambios']] as const) : []),
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                aria-current={tab === id ? 'page' : undefined}
                className={`relative px-3 py-2.5 text-sm font-medium transition-colors ${
                  tab === id
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {label}
                {tab === id && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-t-full bg-emerald-600 dark:bg-emerald-500" />
                )}
              </button>
            ))}
          </div>
        )}

        <div className="overflow-y-auto flex-1">
          <form onSubmit={handleSubmit} className="p-6">
          {error && (
            <div className="mb-6 p-4 bg-rose-50 text-rose-600 rounded-xl text-sm border border-rose-100">
              {error}
            </div>
          )}

          {(!isDrawer || tab === 'detalle') && (
          <div className={isDrawer ? 'grid grid-cols-1 gap-6' : 'grid grid-cols-1 md:grid-cols-3 gap-8'}>
            {/* Columna Izquierda: Imagen y Estado */}
            <div className="space-y-6">
              {f.show('image') && (
              <div>
                <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-2">{f.label('image', 'Imagen del Repuesto')}</label>
                <div 
                  className={`border-2 border-dashed border-slate-200 dark:border-slate-700 rounded-2xl p-4 text-center hover:bg-slate-50 dark:hover:bg-slate-800 dark:bg-slate-950 transition-colors cursor-pointer relative group overflow-hidden ${isDrawer ? 'max-w-[240px]' : ''}`}
                  onClick={() => document.getElementById('image-upload')?.click()}
                >
                  {imagePreview ? (
                    <div className="relative aspect-square w-full">
                      <img src={imagePreview} alt="Preview" className="w-full h-full object-cover rounded-xl" />
                      {!readOnly && (
                        <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center rounded-xl">
                          <span className="text-white font-medium flex items-center gap-2">
                            <Upload size={18} /> Cambiar foto
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="py-12 flex flex-col items-center text-slate-400">
                      <div className="w-16 h-16 bg-slate-100 dark:bg-slate-800 rounded-2xl flex items-center justify-center mb-3">
                        <Upload size={24} className="text-slate-500 dark:text-slate-400" />
                      </div>
                      <span className="text-sm font-medium">Click para subir foto</span>
                      <span className="text-xs mt-1">PNG, JPG hasta 5MB</span>
                    </div>
                  )}
                  {!readOnly && (
                    <input id="image-upload" type="file" accept="image/*" className="hidden" onChange={handleImageChange} />
                  )}
                </div>

                {!readOnly && (
                  <button 
                    type="button"
                    onClick={() => setIsImageSearchModalOpen(true)}
                    className="w-full mt-3 flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-50 text-blue-700 hover:bg-blue-100 dark:hover:bg-slate-700 rounded-xl font-medium transition-colors border border-blue-200"
                  >
                    🪄 Buscar en la Web
                  </button>
                )}
              </div>
              )}

              <div>
                <label className="flex items-center gap-3 p-4 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 dark:bg-slate-800 transition-colors">
                  <input
                    type="checkbox"
                    disabled={readOnly}
                    checked={formData.is_active}
                    onChange={(e) => setFormData({ ...formData, is_active: e.target.checked })}
                    className="w-5 h-5 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500 disabled:opacity-50"
                  />
                  <div>
                    <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {formData.is_active ? 'Repuesto Activo' : 'Descontinuado'}
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Desmarca para marcarlo como descontinuado (conserva el historial).
                    </span>
                  </div>
                </label>
              </div>
            </div>

            {/* Columnas Derecha: Campos */}
            <div className="md:col-span-2 space-y-5">
              <div className="max-w-xs">
                <label title="Identificador del repuesto; se usa para buscarlo y en las etiquetas QR." className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">Código Interno</label>
                <input
                  type="text"
                  disabled
                  value={item ? formData.internal_code : 'Autogenerado al guardar'}
                  className="w-full px-4 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 rounded-xl font-mono text-sm"
                />
              </div>

              <div>
                <label title="Nombre con el que lo buscarán los técnicos. Sé específico: medida, marca y modelo." className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">Nombre del Repuesto *</label>
                <input
                  type="text"
                  required
                  readOnly={readOnly}
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition-shadow read-only:bg-slate-100 read-only:text-slate-600 dark:read-only:bg-slate-800 dark:read-only:text-slate-300"
                  placeholder="Ej. Balero SKF 6204"
                />
              </div>

              {f.show('description') && (
              <div>
                <label title="Detalle opcional para distinguirlo (material, acabado, uso)." className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">{f.label('description', 'Descripción')}{f.required('description') ? ' *' : ''}</label>
                <textarea
                  rows={2}
                  required={f.required('description')}
                  readOnly={readOnly}
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition-shadow resize-none read-only:bg-slate-100 read-only:text-slate-600 dark:read-only:bg-slate-800 dark:read-only:text-slate-300"
                  placeholder="Detalles técnicos, notas..."
                />
              </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {f.show('category') && (
                <div>
                  <label title="Familia del repuesto; agrupa búsquedas y reportes." className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">{f.label('category', 'Categoría')}{f.required('category') ? ' *' : ''}</label>
                  <SearchableSelect
                    disabled={readOnly}
                    value={formData.category_id}
                    onChange={(category_id) => setFormData({ ...formData, category_id })}
                    options={categories.map((c) => ({ value: c.id, label: c.name }))}
                    allowEmpty
                    emptyLabel="-- Sin categoría --"
                    placeholder="Buscar categoría…"
                  />
                </div>
                )}
                {f.show('location') && (
                <div>
                  <label title="Lugar físico donde se guarda (estante, almacén, zona)." className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">{f.label('location', 'Ubicación')}{f.required('location') ? ' *' : ''}</label>
                  <SearchableSelect
                    disabled={readOnly}
                    value={formData.location_id}
                    onChange={(location_id) => setFormData({ ...formData, location_id })}
                    options={locations.map((l) => ({ value: l.id, label: l.name }))}
                    allowEmpty
                    emptyLabel="-- Sin ubicación --"
                    placeholder="Buscar ubicación…"
                  />
                </div>
                )}
                {f.show('vendor') && (
                <div>
                  <label title="Quién lo surte. Sin proveedor no se puede generar una compra automática." className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">{f.label('vendor', 'Proveedor')}{f.required('vendor') ? ' *' : ''}</label>
                  <SearchableSelect
                    disabled={readOnly}
                    value={formData.vendor_id}
                    onChange={(vendor_id) => setFormData({ ...formData, vendor_id })}
                    options={vendors.map((v) => ({ value: v.id, label: v.name }))}
                    allowEmpty
                    emptyLabel="-- Sin proveedor --"
                    placeholder="Buscar proveedor…"
                  />
                </div>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 p-4 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
                {f.show('cost') && (
                <div>
                  <label title="Precio unitario de compra; se usa para valuar inventario y el costo de las refacciones." className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">{f.label('cost', 'Costo ($)')}{f.required('cost') ? ' *' : ''}</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    disabled={readOnly}
                    value={formData.purchase_cost}
                    onChange={(e) => setFormData({ ...formData, purchase_cost: e.target.value })}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 disabled:opacity-50 disabled:bg-slate-100 dark:disabled:bg-slate-800"
                  />
                </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    {item ? 'Stock Actual' : 'Stock inicial'}
                  </label>
                  <input
                    type="number"
                    step={qtyStep(formData.qty_mode)}
                    min="0"
                    required
                    disabled={!!item || readOnly}
                    value={formData.stock}
                    onChange={(e) => setFormData({ ...formData, stock: e.target.value })}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 disabled:opacity-50 disabled:bg-slate-100 dark:disabled:bg-slate-800"
                    title={item ? 'El stock solo cambia con movimientos de inventario' : 'Se registra como levantamiento de inventario'}
                  />
                  {!item && !readOnly && (
                    <p className="mt-1 text-[10px] leading-snug text-slate-400 dark:text-slate-500">
                      Si es mayor a 0, se crea un movimiento de entrada: Levantamiento de inventario (stock inicial).
                    </p>
                  )}
                  {!!item && (
                    <p className="mt-1 text-[10px] leading-snug text-slate-400 dark:text-slate-500">
                      Solo cambia con movimientos (entrada/salida).
                    </p>
                  )}
                </div>
                <div>
                  <label title="Cantidad mínima que debe existir; al bajar de ahí el repuesto entra en «Stock bajo»." className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">{f.label('minimum_inventory', 'Stock Mínimo')}</label>
                  <input
                    type="number"
                    step={qtyStep(formData.qty_mode)}
                    min="0"
                    required
                    disabled={readOnly}
                    value={formData.minimum_inventory}
                    onChange={(e) => setFormData({ ...formData, minimum_inventory: e.target.value })}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 disabled:opacity-50 disabled:bg-slate-100 dark:disabled:bg-slate-800"
                  />
                </div>
                <div>
                  <label title="Unidad de medida: pieza, metro, litro, kilogramo…" className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">{f.label('uom', 'Unidad')}</label>
                  <SearchableSelect
                    required
                    disabled={readOnly}
                    value={formData.uom}
                    onChange={(name) => {
                      const u = uoms.find((x) => x.name === name);
                      setFormData({
                        ...formData,
                        uom: name,
                        qty_mode: (u?.default_qty_mode === 'DECIMAL' ? 'DECIMAL' : 'INTEGER') as QtyMode,
                      });
                    }}
                    options={[
                      ...uoms.map((u) => ({ value: u.name, label: u.name })),
                      ...(formData.uom && !uoms.find((u) => u.name === formData.uom)
                        ? [{ value: formData.uom, label: formData.uom }]
                        : []),
                    ]}
                    placeholder="Buscar unidad…"
                    inputClassName="w-full px-3 py-2 pr-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 disabled:opacity-50 disabled:bg-slate-100 dark:disabled:bg-slate-800"
                  />
                </div>
                {f.show('qty_mode') && (
                <div>
                  <label title="Enteros: solo piezas completas. Decimales: permite fracciones (metros, litros)." className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">{f.label('qty_mode', 'Cantidades')}</label>
                  <SearchableSelect
                    disabled={readOnly}
                    value={formData.qty_mode}
                    onChange={(qty_mode) => setFormData({ ...formData, qty_mode: qty_mode as QtyMode })}
                    options={[
                      { value: 'INTEGER', label: 'Enteros' },
                      { value: 'DECIMAL', label: 'Decimales' },
                    ]}
                    placeholder="Cantidades…"
                    title="Enteros (piezas) o decimales (litros, kg…)"
                    inputClassName="w-full px-3 py-2 pr-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 disabled:opacity-50 disabled:bg-slate-100 dark:disabled:bg-slate-800"
                  />
                </div>
                )}
              </div>
            </div>
          </div>
          )}

          {item && (!isDrawer || tab === 'detalle') && (
            <div className="mt-6">
              <CustomFieldsSection entity="ITEM" entityId={item.id} canWrite={!readOnly} isOpen />
            </div>
          )}

          {item && (!isDrawer || tab === 'movimientos') && (
            <div className="mt-8 pt-6 border-t border-slate-100 dark:border-slate-800">
              <div className="flex justify-between items-center mb-4 gap-3 flex-wrap">
                <h3 className="text-lg font-bold text-slate-800 dark:text-slate-100">Historial de Movimientos</h3>
                <SearchableSelect
                  value={dateFilter}
                  onChange={(v) => setDateFilter(v as DateFilter)}
                  options={[
                    { value: 'all', label: 'Todo el historial' },
                    { value: 'this_week', label: 'Semana Actual' },
                    { value: 'last_week', label: 'Última Semana' },
                    { value: 'this_month', label: 'Último Mes' },
                    { value: 'last_3_months', label: 'Últimos 3 Meses' },
                  ]}
                  placeholder="Filtrar historial…"
                  className="min-w-[11rem]"
                  inputClassName="px-3 py-2 pr-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-sm focus:ring-2 focus:ring-emerald-500 font-medium text-slate-700 dark:text-slate-200"
                />
              </div>
              
              <div className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                <div className="max-h-60 overflow-y-auto">
                  <table className="w-full text-left text-sm text-slate-600 dark:text-slate-400">
                    <thead className="bg-slate-100/50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 sticky top-0 border-b border-slate-200 dark:border-slate-700">
                      <tr>
                        <th className="px-4 py-3 font-semibold">Fecha</th>
                        <th className="px-4 py-3 font-semibold">Usuario</th>
                        <th className="px-4 py-3 font-semibold text-right">Cantidad</th>
                        <th className="px-4 py-3 font-semibold">Motivo</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {historyLoading && (
                        <tr>
                          <td colSpan={4} className="px-4 py-6 text-center text-slate-500 dark:text-slate-400">
                            <span className="inline-flex items-center gap-2">
                              <Loader2 size={16} className="animate-spin text-emerald-600" />
                              Cargando historial…
                            </span>
                          </td>
                        </tr>
                      )}
                      {!historyLoading && paginatedHistory.map(tx => (
                        <tr key={tx.id} className="hover:bg-slate-100 dark:hover:bg-slate-800/50 dark:bg-slate-800/50 transition-colors">
                          <td className="px-4 py-3 whitespace-nowrap">{formatDateTime(tx.created_at)}</td>
                          <td className="px-4 py-3">{tx.user?.name}</td>
                          <td className="px-4 py-3 text-right">
                            <span className={`inline-flex items-center px-2 py-1 rounded font-bold text-xs ${tx.amount > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
                              {tx.amount > 0 ? '+' : ''}{tx.amount}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-500 dark:text-slate-400 text-xs">{tx.reason}</td>
                        </tr>
                      ))}
                      {!historyLoading && filteredTransactions.length === 0 && (
                        <tr>
                          <td colSpan={4} className="px-4 py-6 text-center text-slate-500 dark:text-slate-400">
                            No hay movimientos en este periodo.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {filteredTransactions.length > HISTORY_PER_PAGE && (
                  <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-t border-slate-200 dark:border-slate-700 bg-white/60 dark:bg-slate-900/40">
                    <p className="text-xs text-slate-500">
                      {(historyPage - 1) * HISTORY_PER_PAGE + 1}–
                      {Math.min(historyPage * HISTORY_PER_PAGE, filteredTransactions.length)} de{' '}
                      {filteredTransactions.length}
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                        disabled={historyPage === 1}
                        className="px-3 py-1.5 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        Anterior
                      </button>
                      <button
                        type="button"
                        onClick={() => setHistoryPage((p) => Math.min(historyTotalPages, p + 1))}
                        disabled={historyPage === historyTotalPages}
                        className="px-3 py-1.5 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        Siguiente
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {isDrawer && item && tab === 'equipos' && (
            <div className="p-1">
              <ItemAssetsTab itemId={item.id} />
            </div>
          )}

          {isDrawer && item && tab === 'cambios' && canSeeHistory && (
            <div className="mt-2">
              <ChangeHistoryPanel kind="item" id={item.id} />
            </div>
          )}

          {isDrawer && item && tab === 'archivos' && (
            <div className="p-1">
              <ItemFilesTab itemId={item.id} canManage={hasPermission('MANAGE_INVENTORY')} />
            </div>
          )}

          {(!isDrawer || tab === 'detalle') && (
          <div className="mt-8 pt-6 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 text-slate-600 dark:text-slate-400 font-medium hover:bg-slate-100 dark:hover:bg-slate-800 dark:bg-slate-800 rounded-xl transition-colors"
            >
              {readOnly ? 'Cerrar' : 'Cancelar'}
            </button>
            {!readOnly && (
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-5 py-2.5 bg-emerald-600 text-white font-medium rounded-xl hover:bg-emerald-700 transition-colors flex items-center gap-2 shadow-sm shadow-emerald-600/20 disabled:opacity-70"
              >
                <Save size={18} />
                {isSubmitting ? 'Guardando...' : 'Guardar Repuesto'}
              </button>
            )}
          </div>
          )}
          </form>
        </div>
      </div>

      <ImageSearchModal 
        isOpen={isImageSearchModalOpen}
        onClose={() => setIsImageSearchModalOpen(false)}
        initialQuery={formData.name}
        onImageSelected={(file) => {
          setImageFile(file);
          setImagePreview(URL.createObjectURL(file));
        }}
      />
    </div>
  );
};