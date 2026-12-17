import { useAnimatedClose } from '../hooks/useAnimatedClose';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useBackToClose } from '../hooks/useBackToClose';
import { useState, useEffect } from 'react';
import { X, Database, MapPin, Tag, Activity, Settings, Ban, FileText, Download, Eye, DollarSign, Truck, AlertTriangle, Clock, Wrench, Package, CalendarClock, Layers, Pencil, Loader2 } from 'lucide-react';
import type { Asset, AssetMetrics } from '../api/assets';
import { getAssetMetrics, getAssetById } from '../api/assets';
import { useFieldConfig } from '../api/fieldConfig';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { format } from 'date-fns';
import { dateFnsLocale } from '../i18n/locale';
import { formatWorkOrderFolio } from '../utils/folio';
import { ASSET_KIND_LABELS } from '../utils/assetSection';
import { formatCurrency } from '../utils/currency';
import { InfoTip } from './common/InfoTip';
import { mediaUrl } from '../utils/mediaUrl';
import { useAuth } from '../context/AuthContext';
import { ChangeHistoryPanel } from './common/ChangeHistoryPanel';
import { ItemModal } from './inventory/ItemModal';
import { getItemById, getCategories, getLocations, getVendors } from '../api/inventory';
import type { Item, ItemCategory, ItemLocation, Vendor } from '../api/inventory';
import { AssetMeters } from './assets/AssetMeters';
import { useModuleEnabled } from '../hooks/useFeatures';
import { CustomFieldsSection } from './common/CustomFieldsSection';
import { AssetDowntimes } from './assets/AssetDowntimes';
import { FilesPanel } from './common/FilesPanel';
import { AssetHierarchyPanel } from './assets/AssetHierarchyPanel';
import { WarrantyNotice } from './assets/WarrantyNotice';

interface Props {
  asset: Asset | null;
  isOpen: boolean;
  onClose: () => void;
  /** Abre el modal de edición (mismo CreateAssetModal que la tabla). */
  onEdit?: (asset: Asset) => void;
  canEdit?: boolean;
  /** `drawer` abre el detalle como panel lateral derecho (mismo patrón que Repuestos). */
  variant?: 'modal' | 'drawer';
  /** Pestaña con la que abre (p. ej. 'family' al navegar por la jerarquía). */
  initialTab?: DetailTab;
  /** Avisa que el equipo cambió (p. ej. se movió de equipo padre) para refrescar la lista. */
  onChanged?: () => void;
}

export type DetailTab = 'overview' | 'info' | 'family' | 'metrics' | 'history' | 'meters' | 'downtimes' | 'files' | 'changes';

const WO_STATUS_LABELS: Record<string, string> = {
  PENDIENTE: 'Pendiente',
  EN_PROCESO: 'En Proceso',
  EN_ESPERA: 'En Espera',
  FINALIZADO: 'Finalizado',
  ANULADO: 'Anulado',
};

export const AssetDetailModal = ({ asset, isOpen, onClose, onEdit, canEdit, variant = 'modal', initialTab, onChanged }: Props) => {
  const { closing, requestClose } = useAnimatedClose(onClose, isOpen);
  useEscapeKey(requestClose, isOpen && !closing);
  useBackToClose(requestClose, isOpen);
  const isDrawer = variant === 'drawer';
  const { hasPermission, user } = useAuth();
  // Nombres y visibilidad configurados en «Campos de Manvik» (M-4). Un campo oculto que sí tiene
  // dato se sigue mostrando para no esconder información capturada antes.
  const assetFields = useFieldConfig('ASSET');
  const showAssetField = (key: string, value: unknown) =>
    assetFields.show(key) || (value !== null && value !== undefined && value !== '');
  const canManageItems = hasPermission('MANAGE_INVENTORY');
  const canSeeChanges = hasPermission('MANAGE_ASSETS');
  const metersOn = useModuleEnabled('meters');
  const [activeTab, setActiveTab] = useState<DetailTab>(initialTab ?? 'info');
  const [metrics, setMetrics] = useState<AssetMetrics | null>(null);
  const [assetDetail, setAssetDetail] = useState<Asset | null>(null);
  const [isLoadingMetrics, setIsLoadingMetrics] = useState(false);
  const [itemDetail, setItemDetail] = useState<Item | null>(null);
  const [itemReadOnly, setItemReadOnly] = useState(true);
  const [itemCats, setItemCats] = useState<ItemCategory[]>([]);
  const [itemLocs, setItemLocs] = useState<ItemLocation[]>([]);
  const [itemVendors, setItemVendors] = useState<Vendor[]>([]);
  const [openingItem, setOpeningItem] = useState(false);

  const [detailTick, setDetailTick] = useState(0);
  useEffect(() => {
    if (!isOpen || !asset?.id) return;
    let cancelled = false;
    // Al recargar el mismo equipo se conserva lo que ya se ve; al cambiar de equipo se limpia.
    setAssetDetail((prev) => (prev?.id === asset.id ? prev : null));
    getAssetById(asset.id)
      .then((full) => { if (!cancelled) setAssetDetail(full); })
      .catch(() => { if (!cancelled) setAssetDetail(null); });
    return () => { cancelled = true; };
  }, [isOpen, asset?.id, detailTick]);

  const panelClass = `bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col ${
    isDrawer ? 'h-full w-full max-w-3xl' : 'rounded-3xl w-full max-w-4xl max-h-[90vh]'
  } ${
    closing
      ? (isDrawer ? 'animate-slide-out-right' : 'animate-zoom-out')
      : (isDrawer ? 'animate-in slide-in-from-right duration-300' : 'animate-in zoom-in-95 duration-200')
  }`;
  const fetchMetrics = async () => {
    if (!asset) return;
    setIsLoadingMetrics(true);
    try {
      const data = await getAssetMetrics(asset.id);
      setMetrics(data);
    } catch (error) {
      console.error("Error fetching metrics", error);
    } finally {
      setIsLoadingMetrics(false);
    }
  };

  useEffect(() => {
    if (isOpen && asset) {
      setActiveTab(initialTab ?? 'info');
      fetchMetrics();
    }
  }, [isOpen, asset]);

  const openItemDetail = async (itemId: string) => {
    setOpeningItem(true);
    try {
      const [item, cats, locs, vendors] = await Promise.all([
        getItemById(itemId),
        getCategories(),
        getLocations(),
        getVendors(),
      ]);
      if (!item) return;
      setItemCats(cats);
      setItemLocs(locs);
      setItemVendors(vendors);
      setItemReadOnly(true);
      setItemDetail(item);
    } catch {
      // si no carga el detalle, no abrimos
    } finally {
      setOpeningItem(false);
    }
  };

  if (!isOpen || !asset) return null;

  const overview = metrics?.overview;

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'OPERATIVO':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-medium bg-emerald-100 text-emerald-700">
            <Activity size={16} /> Operativo
          </span>
        );
      case 'EN_MANTENIMIENTO':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-medium bg-amber-100 text-amber-700">
            <Settings size={16} /> Mantenimiento
          </span>
        );
      case 'FUERA_DE_SERVICIO':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-medium bg-red-100 text-red-700">
            <Ban size={16} /> Fuera de Servicio
          </span>
        );
      default:
        return <span className="px-3 py-1 rounded-full text-sm font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">{status}</span>;
    }
  };

  return (
    <>
    <div
      className={`fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm ${isDrawer ? 'flex justify-end' : 'flex items-center justify-center p-4 animate-in fade-in duration-200'}`}
      onClick={isDrawer ? requestClose : undefined}
    >
      <div
        onClick={isDrawer ? (event) => event.stopPropagation() : undefined}
        className={panelClass}
      >
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-100 dark:border-slate-800 flex justify-between items-start bg-slate-50/50 dark:bg-slate-900/50">
          <div className="flex gap-4">
            <div className="w-12 h-12 rounded-2xl bg-blue-100 text-blue-600 flex items-center justify-center flex-shrink-0">
              <Database size={24} />
            </div>
            <div>
              <div className="flex items-center gap-3 mb-1">
                <span className="text-sm font-mono font-medium text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-900 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700">
                  {asset.internal_code}
                </span>
                {getStatusBadge(asset.status)}
              </div>
              <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100">{asset.name}</h2>
              {(assetDetail?.parent || (assetDetail?._count?.children ?? 0) > 0) && (
                <button
                  type="button"
                  onClick={() => setActiveTab('family')}
                  className="mt-0.5 text-left text-[12px] text-slate-500 hover:text-emerald-700 hover:underline"
                >
                  {assetDetail?.parent ? `Componente de ${assetDetail.parent.name}` : 'Equipo principal'}
                  {(assetDetail?._count?.children ?? 0) > 0 ? ` · ${assetDetail?._count?.children} componente(s) directo(s)` : ''}
                </button>
              )}
            </div>
          </div>
          <button 
            onClick={requestClose}
            className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 dark:text-slate-400 hover:bg-white dark:bg-slate-900 rounded-xl transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-6 pt-4 border-b border-slate-100 dark:border-slate-800 flex gap-4 sm:gap-6 overflow-x-auto">
          {([
            ['overview', 'De un vistazo'],
            ['info', 'Información'],
            ['family', 'Jerarquía'],
            ['metrics', 'KPIs'],
            ...(metersOn ? ([['meters', 'Medidores']] as const) : []),
            ['downtimes', 'Paros'],
            ['files', 'Archivos'],
            ['history', 'Historial'],
            ...(canSeeChanges ? ([['changes', 'Cambios']] as const) : []),
          ] as const).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`pb-4 text-sm font-medium transition-colors relative whitespace-nowrap ${activeTab === id ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:text-slate-200'}`}
            >
              {label}
              {activeTab === id && <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-emerald-600 dark:bg-emerald-500 rounded-t-full" />}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto flex-1 bg-slate-50 dark:bg-slate-950/30">

          {activeTab === 'overview' && (
            <div className="space-y-5">
              {isLoadingMetrics ? (
                <div className="flex items-center justify-center py-20 text-slate-400">
                  <Activity className="animate-spin mr-2" /> Cargando resumen...
                </div>
              ) : (
                <>
                  <WarrantyNotice until={(assetDetail ?? asset).warranty_until} notes={(assetDetail ?? asset).warranty_notes} compact />
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm">
                      <div className="text-[10px] uppercase font-bold text-slate-400 mb-1">Costo refacciones</div>
                      <div className="text-lg font-black text-slate-800 dark:text-slate-100">{formatCurrency(overview?.parts_cost_total || 0)}</div>
                    </div>
                    <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm">
                      <div className="text-[10px] uppercase font-bold text-slate-400 mb-1">Valor activo</div>
                      <div className="text-lg font-black text-slate-800 dark:text-slate-100">{formatCurrency(overview?.asset_price || asset.price || 0)}</div>
                    </div>
                    <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm">
                      <div className="text-[10px] uppercase font-bold text-slate-400 mb-1">Costo acumulado</div>
                      <div className="text-lg font-black text-emerald-700 dark:text-emerald-400">{formatCurrency(overview?.total_cost || 0)}</div>
                    </div>
                    <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm">
                      <div className="text-[10px] uppercase font-bold text-slate-400 mb-1">MTTR / MTBF</div>
                      <div className="text-sm font-bold text-slate-800 dark:text-slate-100">
                        {metrics && metrics.mttr_hours > 0 ? `${metrics.mttr_hours}h` : '—'} / {metrics && metrics.mtbf_hours > 0 ? `${metrics.mtbf_hours}h` : '—'}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm">
                      <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100 mb-3 flex items-center gap-2">
                        <Wrench size={16} className="text-blue-500" /> Últimas órdenes
                      </h3>
                      {overview?.recent_orders?.length ? (
                        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                          {overview.recent_orders.map((wo) => (
                            <li key={wo.id} className="py-2.5 flex justify-between gap-2 text-sm">
                              <div className="min-w-0">
                                <div className="font-medium text-slate-800 dark:text-slate-100 truncate">
                                  {formatWorkOrderFolio(wo.folio)} · {wo.title}
                                </div>
                                <div className="text-xs text-slate-400">
                                  {format(new Date(wo.created_at), 'dd MMM yyyy', { locale: dateFnsLocale() })} · {wo.maintenance_type}
                                </div>
                              </div>
                              <span className="text-[10px] font-bold uppercase shrink-0 px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 h-fit">
                                {WO_STATUS_LABELS[wo.status] || wo.status}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-sm text-slate-400 py-4 text-center">Sin órdenes registradas</p>
                      )}
                    </div>

                    <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm">
                      <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100 mb-3 flex items-center gap-2">
                        <AlertTriangle size={16} className="text-orange-500" /> Fallas RCA frecuentes
                        <InfoTip text="Análisis de Causa Raíz (RCA): problemas y causas más frecuentes registrados en el Árbol de Fallas de las órdenes correctivas de este activo." label="Ayuda: Fallas RCA" />
                      </h3>
                      {overview?.top_failures?.length ? (
                        <ul className="space-y-2">
                          {overview.top_failures.map((f, idx: number) => (
                            <li key={idx} className="flex justify-between items-start gap-2 text-sm p-2 rounded-xl bg-slate-50 dark:bg-slate-950/50">
                              <div>
                                <div className="font-medium text-slate-800 dark:text-slate-100">{f.problem}</div>
                                {f.cause && <div className="text-xs text-slate-500">{f.cause}</div>}
                              </div>
                              <span className="text-xs font-bold text-orange-600 bg-orange-50 dark:bg-orange-950/40 px-2 py-0.5 rounded-full">{f.count}×</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-sm text-slate-400 py-4 text-center">Sin RCA registrado en correctivas</p>
                      )}
                    </div>

                    <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm">
                      <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100 mb-3 flex items-center gap-2">
                        <CalendarClock size={16} className="text-violet-500" /> PMs próximos / vencidos
                        <InfoTip text="Mantenimientos Preventivos (PM): planes activos de este equipo cuya próxima fecha de vencimiento ya pasó o cae en los próximos 60 días." label="Ayuda: PMs" />
                      </h3>
                      {overview?.upcoming_pms?.length ? (
                        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                          {overview.upcoming_pms.map((pm) => {
                            const due = new Date(pm.next_due_date);
                            const overdue = due < new Date();
                            return (
                              <li key={pm.id} className="py-2.5 flex justify-between gap-2 text-sm">
                                <span className="font-medium text-slate-800 dark:text-slate-100 truncate">{pm.title}</span>
                                <span className={`text-xs font-semibold shrink-0 ${overdue ? 'text-red-600' : 'text-slate-500'}`}>
                                  {format(due, 'dd MMM yyyy', { locale: dateFnsLocale() })}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      ) : (
                        <p className="text-sm text-slate-400 py-4 text-center">Sin preventivos en los próximos 60 días</p>
                      )}
                    </div>

                    <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm">
                      <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100 mb-3 flex items-center gap-2">
                        <Package size={16} className="text-red-500" /> Stock crítico relacionado
                        <InfoTip text="Repuestos ligados a los planes preventivos de este activo cuyo stock actual es igual o menor al mínimo configurado." label="Ayuda: Stock crítico" />
                      </h3>
                      {overview?.critical_stock?.length ? (
                        <ul className="space-y-2">
                          {overview.critical_stock.map((item) => (
                            <li key={item.id} className="flex justify-between text-sm p-2 rounded-xl bg-red-50/60 dark:bg-red-950/20 border border-red-100 dark:border-red-900/40">
                              <div>
                                <div className="font-medium text-slate-800 dark:text-slate-100">{item.internal_code}</div>
                                <div className="text-xs text-slate-500 truncate max-w-[180px]">{item.name}</div>
                              </div>
                              <div className="text-right text-xs">
                                <div className="font-bold text-red-600">{item.stock} {item.uom}</div>
                                <div className="text-slate-400">mín {item.minimum_inventory}</div>
                              </div>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-sm text-slate-400 py-4 text-center">Sin alertas de stock en repuestos del plan</p>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
      
          {/* TAB: INFO */}
          {activeTab === 'info' && (
            <div className="space-y-6">
              {canEdit && onEdit && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => onEdit(asset)}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-500 dark:hover:bg-emerald-400 rounded-xl shadow-sm transition-colors"
                  >
                    <Pencil size={16} />
                    Editar
                  </button>
                </div>
              )}

              {/* Image */}
              {asset.image_url && (
                <div className="w-full h-48 sm:h-64 rounded-2xl overflow-hidden bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex-shrink-0 shadow-sm p-2">
                  <img 
                    src={mediaUrl(asset.image_url)} 
                    alt={`Foto de ${asset.name}`} 
                    className="w-full h-full object-contain rounded-xl"
                  />
                </div>
              )}
              
              {/* Description */}
              {asset.description && (
                <div>
                  <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100 mb-2">Descripción</h3>
                  <p className="text-sm text-slate-600 dark:text-slate-400 bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 p-4 rounded-xl leading-relaxed shadow-sm">
                    {asset.description}
                  </p>
                </div>
              )}

              {/* Garantía */}
              <div className="empty:hidden">
                <WarrantyNotice until={(assetDetail ?? asset).warranty_until} notes={(assetDetail ?? asset).warranty_notes} showExpired />
              </div>

              {/* Depreciación */}
              {(() => { const dep = (assetDetail?.depreciation ?? asset?.depreciation); if (!dep?.configured) return null; return (
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
                  <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
                    <DollarSign size={15} className="text-emerald-600" /> Depreciación
                  </h3>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Costo</p>
                      <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
                        ${(dep.cost ?? 0).toLocaleString('es-MX', { maximumFractionDigits: 0 })}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Valor en libros</p>
                      <p className="text-sm font-bold text-emerald-700 dark:text-emerald-400">
                        ${(dep.book_value ?? 0).toLocaleString('es-MX', { maximumFractionDigits: 0 })}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Depreciación mensual</p>
                      <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                        ${dep.monthly.toLocaleString('es-MX', { maximumFractionDigits: 0 })}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Depreciado</p>
                      <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                        {dep.percent_depreciated}%
                        {dep.fully_depreciated ? ' · total' : ''}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className="h-full rounded-full bg-emerald-500"
                      style={{ width: `${Math.min(100, dep.percent_depreciated)}%` }}
                    />
                  </div>
                  <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                    Vida útil {dep.useful_life_years} años · {dep.elapsed_months} de {dep.total_months} meses
                  </p>
                </div>
              ); })()}

              {/* Campos personalizados del activo */}
              <CustomFieldsSection entity="ASSET" entityId={asset.id} canWrite={Boolean(canEdit)} isOpen />


              {/* Details Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {showAssetField('brand', asset.brand) && (
                  <div className="bg-white dark:bg-slate-900 shadow-sm p-4 rounded-2xl border border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 mb-1">
                      <Tag size={16} />
                      <span className="text-xs font-bold uppercase tracking-wider">{assetFields.label('brand', 'Marca')}</span>
                    </div>
                    <div className="text-sm font-medium text-slate-800 dark:text-slate-100">{asset.brand || 'No especificada'}</div>
                  </div>
                )}
                
                {showAssetField('model', asset.model) && (
                  <div className="bg-white dark:bg-slate-900 shadow-sm p-4 rounded-2xl border border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 mb-1">
                      <Settings size={16} />
                      <span className="text-xs font-bold uppercase tracking-wider">{assetFields.label('model', 'Modelo')}</span>
                    </div>
                    <div className="text-sm font-medium text-slate-800 dark:text-slate-100">{asset.model || 'No especificado'}</div>
                  </div>
                )}

                <div className="bg-white dark:bg-slate-900 shadow-sm p-4 rounded-2xl border border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 mb-1">
                    <MapPin size={16} />
                    <span className="text-xs font-bold uppercase tracking-wider">Zona asignada</span>
                  </div>
                  <div className="text-sm font-medium text-slate-800 dark:text-slate-100">{asset.zone?.name || 'Sin Zona'}</div>
                </div>

                {(asset.zone_section?.name || asset.section) && (
                  <div className="bg-white dark:bg-slate-900 shadow-sm p-4 rounded-2xl border border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 mb-1">
                      <MapPin size={16} />
                      <span className="text-xs font-bold uppercase tracking-wider">Sección</span>
                    </div>
                    <div className="text-sm font-medium text-slate-800 dark:text-slate-100">
                      {asset.zone_section?.name || asset.section}
                    </div>
                  </div>
                )}

                <div className="bg-white dark:bg-slate-900 shadow-sm p-4 rounded-2xl border border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 mb-1">
                    <Layers size={16} />
                    <span className="text-xs font-bold uppercase tracking-wider">Tipo de activo</span>
                  </div>
                  <div className="text-sm font-medium text-slate-800 dark:text-slate-100">
                    {asset.asset_kind
                      ? ASSET_KIND_LABELS[asset.asset_kind]
                      : 'No especificado'}
                  </div>
                </div>

                {showAssetField('serial_number', asset.serial_number) && (
                  <div className="bg-white dark:bg-slate-900 shadow-sm p-4 rounded-2xl border border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 mb-1">
                      <Database size={16} />
                      <span className="text-xs font-bold uppercase tracking-wider">{assetFields.label('serial_number', 'Número de Serie')}</span>
                    </div>
                    <div className="text-sm font-medium text-slate-800 dark:text-slate-100">{asset.serial_number || 'No especificado'}</div>
                  </div>
                )}

                {showAssetField('vendor', asset.vendor?.name) && (
                  <div className="bg-white dark:bg-slate-900 shadow-sm p-4 rounded-2xl border border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 mb-1">
                      <Truck size={16} />
                      <span className="text-xs font-bold uppercase tracking-wider">{assetFields.label('vendor', 'Proveedor')}</span>
                    </div>
                    <div className="text-sm font-medium text-slate-800 dark:text-slate-100">{asset.vendor?.name || 'No especificado'}</div>
                  </div>
                )}

                {showAssetField('price', asset.price) && (
                  <div className="bg-white dark:bg-slate-900 shadow-sm p-4 rounded-2xl border border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 mb-1">
                      <DollarSign size={16} />
                      <span className="text-xs font-bold uppercase tracking-wider">{assetFields.label('price', 'Precio de Compra')}</span>
                    </div>
                    <div className="text-sm font-medium text-slate-800 dark:text-slate-100">
                      {asset.price !== undefined && asset.price !== null ? formatCurrency(asset.price) : 'No especificado'}
                    </div>
                  </div>
                )}
              </div>

              {/* Refacciones */}
              <div>
                <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100 mb-2">Refacciones del activo</h3>
                {asset.parts && asset.parts.length > 0 ? (
                  <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-2xl overflow-hidden">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-50 dark:bg-slate-800/60 text-left text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="px-4 py-2.5 font-medium">Refacción</th>
                          <th className="px-4 py-2.5 font-medium">Código</th>
                          <th className="px-4 py-2.5 font-medium text-right">Cantidad</th>
                          <th className="px-4 py-2.5 font-medium text-right">Stock</th>
                          <th className="px-4 py-2.5 font-medium text-right">Costo unitario</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {asset.parts.map((p) => (
                          <tr
                            key={p.id}
                            onClick={() => p.item?.id && void openItemDetail(p.item.id)}
                            className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                          >
                            <td className="px-4 py-2.5 font-medium text-slate-800 dark:text-slate-100">{p.item?.name || '—'}</td>
                            <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400 font-mono text-xs">{p.item?.internal_code || '—'}</td>
                            <td className="px-4 py-2.5 text-right text-slate-700 dark:text-slate-200">{p.quantity} {p.item?.uom || ''}</td>
                            <td className="px-4 py-2.5 text-right text-slate-600 dark:text-slate-300">{p.item?.stock ?? 0}</td>
                            <td className="px-4 py-2.5 text-right font-semibold text-slate-800 dark:text-slate-100">{formatCurrency(p.item?.purchase_cost)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-sm text-slate-500 dark:text-slate-400">Este activo no tiene refacciones asignadas.</p>
                )}
              </div>

              {/* Document / Manual */}
              {asset.document_url && (
                <div className="bg-blue-50/50 border border-blue-100 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                      <FileText size={20} />
                    </div>
                    <div>
                      <h4 className="font-bold text-slate-800 dark:text-slate-100 text-sm">Manual o Documento Adjunto</h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Archivo relacionado con este activo</p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <a 
                      href={mediaUrl(asset.document_url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 dark:bg-slate-950 rounded-xl text-sm font-medium transition-colors"
                    >
                      <Eye size={16} /> Ver
                    </a>
                    <a 
                      href={mediaUrl(asset.document_url)}
                      download
                      className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:hover:bg-emerald-400 text-white rounded-xl text-sm font-medium transition-colors shadow-sm"
                    >
                      <Download size={16} /> Descargar
                    </a>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB: METRICS */}
          {activeTab === 'family' && <AssetHierarchyPanel
              assetId={asset.id}
              canEdit={canEdit}
              onChanged={() => {
                setDetailTick((value) => value + 1);
                onChanged?.();
              }}
            />}

          {activeTab === 'metrics' && (
            <div className="space-y-6">
              {isLoadingMetrics ? (
                <div className="flex items-center justify-center py-20 text-slate-400">
                  <Activity className="animate-spin mr-2" /> Cargando métricas...
                </div>
              ) : metrics ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {/* MTTR */}
                    <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm flex flex-col justify-center items-center text-center">
                      <div className="w-12 h-12 rounded-full bg-orange-100 text-orange-600 flex items-center justify-center mb-3">
                        <Wrench size={24} />
                      </div>
                      <h3 className="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">MTTR (T. Prom. Reparación)</h3>
                      <div className="text-3xl font-black text-slate-800 dark:text-slate-100">
                        {metrics.mttr_hours > 0 ? `${metrics.mttr_hours}h` : 'N/A'}
                      </div>
                      <p className="text-xs text-slate-400 mt-2">Promedio en órdenes correctivas</p>
                    </div>
                    {/* MTBF */}
                    <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm flex flex-col justify-center items-center text-center">
                      <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mb-3">
                        <Activity size={24} />
                      </div>
                      <h3 className="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">MTBF (T. Prom. Entre Fallas)</h3>
                      <div className="text-3xl font-black text-slate-800 dark:text-slate-100">
                        {metrics.mtbf_hours > 0 ? `${metrics.mtbf_hours}h` : 'N/A'}
                      </div>
                      <p className="text-xs text-slate-400 mt-2">Horas operativas entre fallas</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {/* Fallas Graph */}
                    <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm">
                      <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100 mb-4">Cantidad de Fallas (Últimos 6 Meses)</h3>
                      <div className="h-64 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={metrics.monthly_stats}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                            <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#64748b' }} dy={10} />
                            <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#64748b' }} dx={-10} allowDecimals={false} />
                            <Tooltip cursor={{ fill: '#f1f5f9' }} contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }} />
                            <Bar dataKey="failures" name="Fallas" fill="#ef4444" radius={[4, 4, 0, 0]} barSize={30} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>

                    {/* Downtime Graph */}
                    <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm">
                      <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100 mb-4">Horas de Paro / Downtime</h3>
                      <div className="h-64 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={metrics.monthly_stats}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                            <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#64748b' }} dy={10} />
                            <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#64748b' }} dx={-10} />
                            <Tooltip cursor={{ fill: '#f1f5f9' }} contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }} />
                            <Bar dataKey="downtime" name="Horas" fill="#f59e0b" radius={[4, 4, 0, 0]} barSize={30} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="text-center text-slate-500 dark:text-slate-400 py-10">No hay datos de monitoreo disponibles.</div>
              )}
            </div>
          )}

          {/* TAB: MEDIDORES (mantenimiento por uso) */}
          {activeTab === 'meters' && metersOn && (
            <AssetMeters
              assetId={asset.id}
              assetName={asset.name}
              canManage={canEdit ?? hasPermission('MANAGE_ASSETS')}
              canManageTriggers={user?.role === 'ADMINISTRADOR'}
            />
          )}

          {/* TAB: PAROS (MTBF / disponibilidad) */}
          {activeTab === 'downtimes' && (
            <AssetDowntimes
              assetId={asset.id}
              canManage={canEdit ?? hasPermission('MANAGE_ASSETS')}
            />
          )}

          {/* TAB: ARCHIVOS */}
          {activeTab === 'files' && (
            <FilesPanel
              assetId={asset.id}
              folder="Activos"
              canManage={canEdit ?? hasPermission('MANAGE_ASSETS')}
              emptyHint="Sube manuales, fichas técnicas o fotos del equipo."
            />
          )}

          {/* TAB: CAMBIOS (quién cambió qué y cuándo) */}
          {activeTab === 'changes' && canSeeChanges && <ChangeHistoryPanel kind="asset" id={asset.id} />}

          {/* TAB: HISTORY */}
          {activeTab === 'history' && (
            <div className="space-y-4">
              {isLoadingMetrics ? (
                <div className="flex items-center justify-center py-20 text-slate-400">
                  <Activity className="animate-spin mr-2" /> Cargando historial...
                </div>
              ) : metrics && metrics.history?.length > 0 ? (
                <div className="relative border-l-2 border-slate-200 dark:border-slate-700 ml-4 py-2 space-y-6">
                  {metrics.history.map((wo) => {
                    let resolutionTime = 'N/A';
                    let diffMs = wo.accumulated_time_ms ?? 0;
                    if (!diffMs || diffMs <= 0) {
                      const end = wo.completed_at ? new Date(wo.completed_at).getTime() : 0;
                      const start = wo.started_at ? new Date(wo.started_at).getTime() : new Date(wo.created_at).getTime();
                      if (end > start) diffMs = end - start;
                    }
                    if (diffMs > 0) {
                      const hours = Math.floor(diffMs / (1000 * 60 * 60));
                      const mins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
                      resolutionTime = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
                    }
                    const techs = wo.assigned_technicians?.map((t) => t.name).join(', ') || 'Sin asignar';

                    return (
                      <div key={wo.id} className="relative pl-6">
                        <div className="absolute w-4 h-4 bg-white dark:bg-slate-900 border-2 border-emerald-500 rounded-full -left-[9px] top-1"></div>
                        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl shadow-sm border border-slate-100 dark:border-slate-800">
                          <div className="flex justify-between items-start mb-2">
                            <div>
                              <h4 className="font-bold text-slate-800 dark:text-slate-100 inline-flex items-center gap-2">
                                {formatWorkOrderFolio(wo.folio)}: {wo.title}
                                <span className="text-xs font-normal text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950 px-2 py-0.5 rounded-full border border-slate-100 dark:border-slate-800">
                                  {techs}
                                </span>
                              </h4>
                            </div>
                            <span className="text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 px-2 py-1 rounded-md whitespace-nowrap ml-2">
                              {format(new Date(wo.completed_at || wo.created_at), "dd MMM, yyyy", { locale: dateFnsLocale() })}
                            </span>
                          </div>
                          <p className="text-sm text-slate-500 dark:text-slate-400 mb-2">{wo.resolution_notes || wo.description || "Sin detalles de resolución."}</p>
                          <div className="flex gap-2 items-center mt-3 pt-3 border-t border-slate-50">
                             <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                               {wo.maintenance_type}
                             </span>
                             {wo.machine_stopped && (
                               <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-red-100 text-red-600">
                                 PARO DE MÁQUINA
                               </span>
                             )}
                             <div className="ml-auto text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                               <Clock size={14} className="text-emerald-400" />
                               Tiempo de resolución: <span className="text-slate-700 dark:text-slate-200 font-bold">{resolutionTime}</span>
                             </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-center bg-white dark:bg-slate-900 p-10 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm">
                  <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-slate-50 dark:bg-slate-950 text-slate-400 mb-3">
                    <Clock size={24} />
                  </div>
                  <h3 className="text-lg font-medium text-slate-800 dark:text-slate-100">No hay historial</h3>
                  <p className="text-slate-500 dark:text-slate-400">Este activo aún no tiene órdenes de trabajo completadas.</p>
                </div>
              )}
            </div>
          )}

        </div>
      </div>
    </div>

    <ItemModal
      isOpen={!!itemDetail}
      onClose={() => setItemDetail(null)}
      onSaved={() => setItemDetail(null)}
      item={itemDetail || undefined}
      categories={itemCats}
      locations={itemLocs}
      vendors={itemVendors}
      readOnly={itemReadOnly}
      onRequestEdit={canManageItems ? () => setItemReadOnly(false) : undefined}
    />

    {openingItem && (
      <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/20 pointer-events-none">
        <Loader2 size={28} className="animate-spin text-blue-600" />
      </div>
    )}
    </>
  );
};