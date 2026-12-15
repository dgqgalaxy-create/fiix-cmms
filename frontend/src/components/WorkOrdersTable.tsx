import React, { useState, useMemo } from 'react';
import type { WorkOrder } from '../api/workOrders';
import { Clock, CheckCircle2, AlertCircle, Wrench, Calendar, MapPin, Tag, User, ChevronUp, ChevronDown, Camera, MessageSquare, Eye, Trash2, MoreVertical, EyeOff, GripVertical, Columns3, Table2, LayoutGrid } from 'lucide-react';
import { SlaBadge } from './SlaBadge';
import { formatWorkOrderFolio } from '../utils/folio';
import { formatTime } from '../utils/dateUtils';
import { mediaUrl } from '../utils/mediaUrl';
import { ContextMenu } from './common/ContextMenu';
import { appLocale } from '../i18n/locale';
import { useFieldConfig } from '../api/fieldConfig';

/** Preferencias de la tabla de OT (anchos, columnas ocultas y vista). */
const WO_TABLE_KEY = 'manvik-wo-table-v1';
type WoCol = 'folio' | 'asset' | 'techs' | 'date' | 'status';

interface Props {
  workOrders: WorkOrder[];
  onRowClick?: (wo: WorkOrder) => void;
  /** Admin/Gestionador: chip «Sin asignar» abre detalle en asignación. */
  onAssignClick?: (wo: WorkOrder) => void;
  /** Admin/Gestionador (+ MANAGE_CALENDAR): ir a calendario para agendar. */
  onScheduleClick?: (wo: WorkOrder) => void;
  /** Eliminar orden (permiso DELETE_WORK_ORDERS). */
  onDelete?: (wo: WorkOrder) => void;
}

const getInitials = (name: string) => {
  return name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase();
};

const formatFriendlyDate = (dateString: string) => {
  try {
    const d = new Date(dateString);
    if (isNaN(d.getTime())) return '-';
    
    const today = new Date();
    const isToday = d.getDate() === today.getDate() && 
                    d.getMonth() === today.getMonth() && 
                    d.getFullYear() === today.getFullYear();
    
    if (isToday) {
      return 'Hoy ' + formatTime(d);
    }
    
    return d.toLocaleString('es-MX', { 
      day: 'numeric', 
      month: 'short', 
      hour: '2-digit', 
      minute: '2-digit' 
    });
  } catch {
    return '-';
  }
};

/** Fechas compactas para listado PDF (dd/mm/aa). */
const formatPrintDate = (dateString?: string | null) => {
  if (!dateString) return '—';
  try {
    const d = new Date(dateString);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString(appLocale(), {
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
    });
  } catch {
    return '—';
  }
};

const commentPreview = (wo: WorkOrder) => {
  const n = wo.comments_count || 0;
  if (n <= 0 || !wo.latest_comment) return null;
  const author = wo.latest_comment.author?.name?.split(' ')[0] || 'Alguien';
  const body = (wo.latest_comment.body || '').trim();
  const text =
    body && !body.startsWith('(archivo)')
      ? body
      : wo.latest_comment.has_attachment
        ? 'Adjunto'
        : 'Comentario';
  return { n, author, text };
};

export const WorkOrdersTable = ({ workOrders, onRowClick, onAssignClick, onScheduleClick, onDelete }: Props) => {
  const [sortField, setSortField] = useState<'folio' | 'asset' | 'date' | 'status'>('folio');
  const [sortDirection, setSortDirection] = useState<'desc' | 'asc'>('desc');
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; wo: WorkOrder } | null>(null);

  // Nombre configurado en «Campos de Manvik» (M-4).
  const fields = useFieldConfig('WORK_ORDER');

  /* ---- Preferencias de tabla: anchos, columnas ocultas y vista ---- */
  const WO_COLUMNS: { key: WoCol; label: string; defaultWidth: number; sort?: 'folio' | 'asset' | 'date' | 'status'; align?: 'left' | 'right' }[] = [
    { key: 'folio', label: 'Orden', defaultWidth: 90, sort: 'folio' },
    { key: 'asset', label: 'Equipo / Tarea', defaultWidth: 380, sort: 'asset' },
    { key: 'techs', label: fields.label('assigned_technicians', 'Técnicos'), defaultWidth: 150 },
    { key: 'date', label: 'Fecha', defaultWidth: 130, sort: 'date' },
    { key: 'status', label: 'Estado', defaultWidth: 140, sort: 'status', align: 'right' },
  ];
  const [widths, setWidths] = useState<Record<WoCol, number>>(() => {
    const base = Object.fromEntries(WO_COLUMNS.map((c) => [c.key, c.defaultWidth])) as Record<WoCol, number>;
    try {
      const raw = localStorage.getItem(WO_TABLE_KEY);
      const saved = raw ? (JSON.parse(raw) as { widths?: Partial<Record<WoCol, number>> }) : null;
      return { ...base, ...(saved?.widths ?? {}) };
    } catch {
      return base;
    }
  });
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [hiddenCols, setHiddenCols] = useState<WoCol[]>(() => {
    try {
      const raw = localStorage.getItem(WO_TABLE_KEY);
      const saved = raw ? (JSON.parse(raw) as { hidden?: WoCol[] }) : null;
      return Array.isArray(saved?.hidden) ? saved!.hidden! : [];
    } catch {
      return [];
    }
  });
  const [view, setView] = useState<'table' | 'cards'>(() => {
    try {
      const raw = localStorage.getItem(WO_TABLE_KEY);
      const saved = raw ? (JSON.parse(raw) as { view?: 'table' | 'cards' }) : null;
      return saved?.view === 'cards' ? 'cards' : 'table';
    } catch {
      return 'table';
    }
  });
  const [openMenu, setOpenMenu] = useState<WoCol | 'columns' | null>(null);
  const resizing = React.useRef<{ key: WoCol; startX: number; startWidth: number } | null>(null);

  React.useEffect(() => {
    try {
      localStorage.setItem(WO_TABLE_KEY, JSON.stringify({ widths, hidden: hiddenCols, view }));
    } catch {
      /* preferencia opcional */
    }
  }, [widths, hiddenCols, view]);

  React.useEffect(() => {
    if (!openMenu) return;
    const close = () => setOpenMenu(null);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [openMenu]);

  React.useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const current = resizing.current;
      if (!current) return;
      event.preventDefault();
      setWidths((prev) => ({
        ...prev,
        [current.key]: Math.max(70, current.startWidth + (event.clientX - current.startX)),
      }));
    };
    const onUp = () => {
      if (!resizing.current) return;
      resizing.current = null;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  const startResize = (event: React.PointerEvent, key: WoCol) => {
    event.preventDefault();
    event.stopPropagation();
    resizing.current = { key, startX: event.clientX, startWidth: widths[key] ?? 120 };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  const visibleColumns = WO_COLUMNS.filter((column) => !hiddenCols.includes(column.key));
  const totalWidth = visibleColumns.reduce((sum, column) => sum + (widths[column.key] ?? column.defaultWidth), 0);
  const applySort = (field: 'folio' | 'asset' | 'date' | 'status', direction?: 'asc' | 'desc') => {
    if (direction) {
      setSortField(field);
      setSortDirection(direction);
      return;
    }
    setSortField(field);
    setSortDirection(sortField === field && sortDirection === 'asc' ? 'desc' : 'asc');
  };
  const colClass = (key: WoCol) => (hiddenCols.includes(key) ? 'hidden' : '');

  const sortedWorkOrders = useMemo(() => {
    return [...workOrders].sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case 'folio':
          cmp = (a.folio || 0) - (b.folio || 0);
          break;
        case 'asset':
          cmp = a.asset.name.localeCompare(b.asset.name);
          break;
        case 'date': {
          const dateA = a.scheduled_date ? new Date(a.scheduled_date).getTime() : 0;
          const dateB = b.scheduled_date ? new Date(b.scheduled_date).getTime() : 0;
          cmp = dateA - dateB;
          break;
        }
        case 'status':
          cmp = a.status.localeCompare(b.status);
          break;
      }
      return sortDirection === 'asc' ? cmp : -cmp;
    });
  }, [workOrders, sortField, sortDirection]);

  const statusBadgePrint =
    'wo-print-status print:gap-0 print:px-0.5 print:py-0 print:text-[7px] print:rounded-sm print:shadow-none print:leading-tight print:[&_svg]:hidden';

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'PENDIENTE':
        return (
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold bg-amber-100 text-amber-800 border border-amber-200 shadow-sm ${statusBadgePrint}`}>
            <Clock size={14} />
            <span className="print:hidden">Pendiente</span>
            <span className="hidden print:inline">Pend.</span>
          </span>
        );
      case 'EN_PROCESO':
        return (
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold bg-blue-100 text-emerald-800 dark:text-emerald-300 border border-blue-200 shadow-sm ${statusBadgePrint}`}>
            <Wrench size={14} />
            <span className="print:hidden">En Proceso</span>
            <span className="hidden print:inline">Proc.</span>
          </span>
        );
      case 'EN_ESPERA':
        return (
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold bg-red-100 text-red-800 border border-red-200 shadow-sm ${statusBadgePrint}`}>
            <AlertCircle size={14} />
            <span className="print:hidden">En Espera</span>
            <span className="hidden print:inline">Esp.</span>
          </span>
        );
      case 'FINALIZADO':
        return (
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200 shadow-sm ${statusBadgePrint}`}>
            <CheckCircle2 size={14} />
            <span className="print:hidden">Finalizado</span>
            <span className="hidden print:inline">Fin.</span>
          </span>
        );
      case 'ANULADO':
        return (
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold bg-slate-200 text-slate-600 dark:text-slate-400 border border-slate-300 shadow-sm line-through ${statusBadgePrint}`}>
            <AlertCircle size={14} />
            <span className="print:hidden">Anulado</span>
            <span className="hidden print:inline">Anul.</span>
          </span>
        );
      default:
        return <span className={`px-2.5 py-1 rounded-md text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 ${statusBadgePrint}`}>{status}</span>;
    }
  };

  if (workOrders.length === 0) {
    return (
      <div className="bg-white dark:bg-slate-900 dark:bg-slate-800 p-12 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 text-center flex flex-col items-center justify-center transition-colors duration-200">
        <div className="inline-flex items-center justify-center w-20 h-20 rounded-full bg-slate-50 dark:bg-slate-950 text-slate-300 dark:text-slate-600 dark:text-slate-400 mb-4 border-4 border-white dark:border-slate-800 shadow-sm">
          <Wrench size={32} />
        </div>
        <h3 className="text-xl font-bold text-slate-800 dark:text-slate-100 dark:text-slate-200">Bandeja Vacía</h3>
        <p className="text-slate-500 dark:text-slate-400 dark:text-slate-300 mt-2 max-w-md">No hay órdenes de trabajo que coincidan con los filtros actuales o aún no se han creado tareas.</p>
      </div>
    );
  }

  return (
    <div className="wo-print-list">
      {/* Barra de la tabla: columnas visibles y vista tabla/tarjetas */}
      <div className="mb-2 flex flex-wrap items-center justify-end gap-2 print:hidden">
        <span className="mr-auto text-[11px] text-slate-400 dark:text-slate-500">
          Arrastra el borde de un encabezado para cambiar el ancho · ⋮ para opciones
        </span>
        <div className="flex overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700">
          <button
            type="button"
            onClick={() => setView('table')}
            aria-pressed={view === 'table'}
            title="Vista de tabla"
            className={`px-2 py-1.5 ${view === 'table' ? 'bg-emerald-600 text-white' : 'text-slate-500 dark:text-slate-300'}`}
          >
            <Table2 size={14} />
          </button>
          <button
            type="button"
            onClick={() => setView('cards')}
            aria-pressed={view === 'cards'}
            title="Vista de tarjetas"
            className={`px-2 py-1.5 ${view === 'cards' ? 'bg-emerald-600 text-white' : 'text-slate-500 dark:text-slate-300'}`}
          >
            <LayoutGrid size={14} />
          </button>
        </div>
        <div className="relative">
          <button
            type="button"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => setOpenMenu(openMenu === 'columns' ? null : 'columns')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Columns3 size={14} /> Columnas
          </button>
          {openMenu === 'columns' && (
            <div
              onPointerDown={(event) => event.stopPropagation()}
              className="absolute right-0 z-30 mt-1 w-52 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900"
            >
              {WO_COLUMNS.map((column) => (
                <label
                  key={column.key}
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <input
                    type="checkbox"
                    checked={!hiddenCols.includes(column.key)}
                    onChange={() =>
                      setHiddenCols((prev) =>
                        prev.includes(column.key) ? prev.filter((key) => key !== column.key) : [...prev, column.key]
                      )
                    }
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  {column.label}
                </label>
              ))}
              <button
                type="button"
                onClick={() => {
                  setHiddenCols([]);
                  setWidths(Object.fromEntries(WO_COLUMNS.map((c) => [c.key, c.defaultWidth])) as Record<WoCol, number>);
                  setOpenMenu(null);
                }}
                className="mt-1 w-full rounded-lg px-2 py-1.5 text-left text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
              >
                Restablecer columnas
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Vista de Tarjetas para Celulares (oculta al imprimir: las tarjetas gastan ~1/4 de hoja c/u) */}
      <div
        className={
          view === 'cards'
            ? 'wo-print-cards grid gap-3 sm:grid-cols-2 xl:grid-cols-3 print:hidden'
            : 'wo-print-cards block xl:hidden print:hidden flex flex-col gap-3'
        }
      >
        {sortedWorkOrders.map((wo) => {
          const cardPhotoUrl = wo.request_image_url || wo.before_image_url;
          const comment = commentPreview(wo);
          return (
        <div 
          key={wo.id} 
          onClick={() => onRowClick && onRowClick(wo)}
          onContextMenu={(e) => { e.preventDefault(); setCtxMenu({ x: e.clientX, y: e.clientY, wo }); }}
          className="group bg-white dark:bg-slate-900 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm hover:shadow-md hover:border-blue-300 dark:hover:border-blue-500 transition-all cursor-pointer overflow-hidden flex flex-col md:flex-row"
        >
          {/* Main Content Area */}
          <div className="relative isolate overflow-hidden p-4 md:p-5 flex-1 flex flex-col">
            {cardPhotoUrl && (
              <div className="pointer-events-none absolute inset-0 z-0" aria-hidden="true">
                <img
                  src={mediaUrl(cardPhotoUrl)}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="absolute inset-0 h-full w-full object-cover object-right opacity-[0.49] blur-[1px] dark:opacity-[0.43]"
                />
                <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.99)_0%,rgba(255,255,255,0.96)_28%,rgba(255,255,255,0.84)_52%,rgba(255,255,255,0.58)_74%,rgba(255,255,255,0.28)_100%)] dark:bg-[linear-gradient(to_right,rgba(30,41,59,0.99)_0%,rgba(30,41,59,0.96)_28%,rgba(30,41,59,0.86)_52%,rgba(15,23,42,0.62)_74%,rgba(15,23,42,0.38)_100%)]" />
                <div className="absolute inset-0 bg-gradient-to-t from-white/45 via-transparent to-white/25 dark:from-slate-900/60 dark:to-slate-800/30" />
              </div>
            )}

            <div className="relative z-10 flex justify-between items-start mb-2 gap-4">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="bg-slate-800 text-white px-2 py-0.5 rounded text-xs font-bold tracking-wide">
                  {formatWorkOrderFolio(wo.folio)}
                </span>

                {(wo.reopen_count ?? 0) > 0 && (
                  <span
                    className="rounded-full border border-orange-300 bg-orange-50 px-1.5 py-0.5 text-[10px] font-bold text-orange-800 dark:border-orange-700 dark:bg-orange-950/40 dark:text-orange-200"
                    title={wo.reopen_reason ? `Reabierta. Motivo: ${wo.reopen_reason}` : 'Reabierta'}
                  >
                    Reabierta
                  </span>
                )}

                {cardPhotoUrl && (
                  <span
                    className="inline-flex items-center justify-center rounded-full border border-emerald-200/80 bg-white/85 p-1 text-emerald-700 shadow-sm backdrop-blur-sm dark:border-emerald-800 dark:bg-slate-900/80 dark:text-emerald-300"
                    title="Incluye foto de la solicitud"
                    aria-label="Incluye foto de la solicitud"
                  >
                    <Camera size={12} />
                  </span>
                )}

                {comment && (
                  <span
                    className="inline-flex items-center gap-1 rounded-full border border-sky-200/90 bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-800 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-200"
                    title={`${comment.n} comentario${comment.n === 1 ? '' : 's'}`}
                  >
                    <MessageSquare size={11} />
                    {comment.n}
                  </span>
                )}
                
                {wo.priority === 'URGENTE' && (
                  <span className="bg-red-50 text-red-600 px-2 py-0.5 rounded text-[10px] font-bold border border-red-100 uppercase tracking-widest flex items-center gap-1">
                    <AlertCircle size={10} /> Urgente
                  </span>
                )}
                
                {wo.maintenance_plan_id && (
                  <span className="bg-purple-50 text-purple-600 px-2 py-0.5 rounded text-[10px] font-bold border border-purple-100 uppercase tracking-widest flex items-center gap-1" title="Generado por Plan Preventivo">
                    <Clock size={10} /> Auto
                  </span>
                )}
                <SlaBadge sla={wo.sla} compact />
              </div>
              <div className="md:hidden">
                {getStatusBadge(wo.status)}
              </div>
            </div>
            
            <h3 className="relative z-10 font-bold text-slate-900 dark:text-slate-100 text-base mb-1 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors flex items-center gap-1.5">
              <User size={16} className="text-slate-400 dark:text-slate-400" />
              {wo.requester_name || wo.created_by?.name || 'Solicitante desconocido'}
            </h3>
            
            <div className="relative z-10 mb-4">
              <p className="text-slate-700 dark:text-slate-200 dark:text-slate-300 font-medium text-sm leading-relaxed">
                {wo.title}
              </p>
              {wo.description && wo.description !== wo.title && (
                <p className="text-slate-500 dark:text-slate-400 dark:text-slate-300 text-sm line-clamp-2 leading-relaxed mt-0.5">
                  {wo.description}
                </p>
              )}
              {comment && (
                <div className="mt-1.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-sky-700/80 dark:text-sky-400/80">
                    Comentarios ({comment.n})…
                  </p>
                  <p className="mt-0.5 flex items-start gap-1.5 text-[11px] text-sky-800/90 dark:text-sky-300/90 line-clamp-2">
                    <MessageSquare size={12} className="mt-0.5 shrink-0 opacity-70" />
                    <span>
                      <span className="font-semibold">{comment.author}:</span> {comment.text}
                    </span>
                  </p>
                </div>
              )}
            </div>

            <div className="relative z-10 mt-auto flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-400 dark:text-slate-300">
              <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-950 px-2.5 py-1 rounded-md border border-slate-100 dark:border-slate-800">
                <div className="w-4 h-4 rounded bg-emerald-100 dark:bg-emerald-900/40 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-400 dark:text-emerald-400 flex items-center justify-center font-bold text-[8px] shrink-0">
                  {wo.asset.name.substring(0, 2).toUpperCase()}
                </div>
                <span className="font-semibold truncate max-w-[120px]" title={wo.asset.name}>{wo.asset.name}</span>
              </div>
              
              {wo.zone?.name && (
                <div className="flex items-center gap-1 text-slate-500 dark:text-slate-400">
                  <MapPin size={14} className="text-slate-400" />
                  <span className="truncate max-w-[100px]">{wo.zone.name}</span>
                </div>
              )}

              <div className="flex items-center gap-1 text-slate-500 dark:text-slate-400">
                <Tag size={14} className="text-slate-400" />
                <span className="font-medium">{wo.maintenance_type}</span>
              </div>
            </div>
          </div>

          {/* Right Sidebar Area (Status, Techs, Times) */}
          <div className="bg-slate-50/80 dark:bg-slate-900/50 p-4 md:p-5 border-t md:border-t-0 md:border-l border-slate-100 dark:border-slate-800 dark:border-slate-700 flex flex-col md:w-64 shrink-0 gap-4">
            
            <div className="hidden md:flex justify-end">
              {getStatusBadge(wo.status)}
            </div>

            <div className="flex flex-col gap-3">
              {/* Technicians */}
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 dark:text-slate-400 tracking-wider mb-1.5 block">Asignado A</span>
                {wo.assigned_technicians && wo.assigned_technicians.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {wo.assigned_technicians.map((t) => (
                      <div key={t.id} className="flex items-center gap-1.5 bg-white dark:bg-slate-900 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 dark:border-slate-600 px-2 py-1 rounded-full shadow-sm" title={t.name}>
                        <div className="w-5 h-5 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-400 flex items-center justify-center text-[9px] font-bold shrink-0">
                          {getInitials(t.name)}
                        </div>
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 dark:text-slate-300">{t.name.split(' ')[0]}</span>
                      </div>
                    ))}
                  </div>
                ) : onAssignClick ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAssignClick(wo);
                    }}
                    className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400 text-xs font-medium italic hover:underline print:pointer-events-none"
                  >
                    <User size={14} /> Sin asignar
                  </button>
                ) : (
                  <div className="flex items-center gap-1.5 text-slate-400 dark:text-slate-400 text-xs italic">
                    <User size={14} /> Sin asignar
                  </div>
                )}
              </div>

              {/* Timing */}
              <div
                className={`space-y-1.5 bg-white dark:bg-slate-900 dark:bg-slate-800 p-2.5 rounded-lg border border-slate-200/60 dark:border-slate-700 shadow-sm ${
                  onScheduleClick
                    ? 'cursor-pointer hover:border-emerald-300 dark:hover:border-emerald-700 transition-colors print:pointer-events-none'
                    : ''
                }`}
                onClick={onScheduleClick ? (e) => {
                  e.stopPropagation();
                  onScheduleClick(wo);
                } : undefined}
                role={onScheduleClick ? 'button' : undefined}
                tabIndex={onScheduleClick ? 0 : undefined}
                onKeyDown={onScheduleClick ? (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    onScheduleClick(wo);
                  }
                } : undefined}
                title={onScheduleClick ? 'Agendar en calendario' : undefined}
              >
                <div className="flex justify-between items-center text-xs">
                  <span className={`font-medium flex items-center gap-1 ${onScheduleClick ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-400'}`}>
                    <Calendar size={12}/> Inicio
                  </span>
                  <span className="font-semibold text-slate-700 dark:text-slate-200 dark:text-slate-300">
                    {wo.scheduled_date ? formatFriendlyDate(wo.scheduled_date) : <span className="text-slate-300 dark:text-slate-600 dark:text-slate-400">-</span>}
                  </span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-400 dark:text-slate-400 font-medium flex items-center gap-1"><AlertCircle size={12}/> Límite</span>
                  <span className={`font-semibold ${wo.due_date && new Date(wo.due_date) < new Date() && wo.status !== 'FINALIZADO' ? 'text-red-600 dark:text-red-400' : 'text-slate-700 dark:text-slate-200 dark:text-slate-300'}`}>
                    {wo.due_date ? formatFriendlyDate(wo.due_date) : <span className="text-slate-300 dark:text-slate-600 dark:text-slate-400">-</span>}
                  </span>
                </div>
              </div>

            </div>
          </div>
        </div>
          );
        })}
      </div>

      {/* Vista de Tabla para Escritorio (+ impresión: forzar tabla aunque el viewport de print sea < xl) */}
      <div className={`wo-print-table print:block bg-white dark:bg-slate-900 dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm overflow-hidden print:rounded-none print:border-0 print:shadow-none ${view === 'cards' ? 'hidden' : 'hidden xl:block'}`}>
        <div className="overflow-x-auto print:overflow-visible">
          <table
            className="table-fixed w-full text-left border-collapse print:text-[9px] print:leading-tight"
            style={{ width: view === 'cards' ? undefined : totalWidth, minWidth: '100%' }}
          >
            <colgroup>
              {visibleColumns.map((column) => (
                <col key={column.key} style={{ width: widths[column.key] }} />
              ))}
            </colgroup>
            <thead className="bg-slate-50/80 dark:bg-slate-900/80 backdrop-blur-md border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 uppercase tracking-wider text-[11px] font-bold shadow-md shadow-[#739239]/40 dark:shadow-[#739239]/20 relative z-10 print:bg-slate-100 print:shadow-none print:text-[8px] print:tracking-normal">
              <tr>
                {visibleColumns.map((column) => (
                  <th
                    key={column.key}
                    scope="col"
                    style={{ width: widths[column.key] }}
                    className={`group relative px-6 py-4 print:px-0.5 print:py-0.5 ${
                      column.key === 'folio' ? 'wo-print-col-orden' : ''
                    } ${column.key === 'asset' ? 'wo-print-col-failure' : ''} ${
                      column.key === 'status' ? 'wo-print-col-status' : ''
                    } ${column.key === 'techs' ? 'print:hidden' : ''} ${
                      column.key === 'date' ? 'print:hidden' : ''
                    } ${column.align === 'right' ? 'text-right' : ''}`}
                  >
                    <div className={`flex items-center gap-1.5 ${column.align === 'right' ? 'justify-end' : ''}`}>
                      {column.sort ? (
                        <button
                          type="button"
                          onClick={() => applySort(column.sort!)}
                          className="flex items-center gap-1.5 uppercase tracking-wider transition-colors hover:text-emerald-600 dark:hover:text-emerald-400"
                        >
                          <span className="print:hidden">{column.label}</span>
                          <span className="hidden print:inline">
                            {column.key === 'asset' ? 'Falla / Equipo' : column.key === 'status' ? 'Est.' : column.label}
                          </span>
                          {sortField === column.sort ? (
                            sortDirection === 'asc'
                              ? <ChevronUp size={14} className="text-emerald-500 print:hidden" />
                              : <ChevronDown size={14} className="text-emerald-500 print:hidden" />
                          ) : (
                            <ChevronUp size={14} className="opacity-0 transition-opacity group-hover:opacity-40 print:hidden" />
                          )}
                        </button>
                      ) : (
                        <span>{column.label}</span>
                      )}

                      <button
                        type="button"
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={() => setOpenMenu(openMenu === column.key ? null : column.key)}
                        aria-label={`Opciones de ${column.label}`}
                        className="ml-auto rounded p-0.5 text-slate-400 opacity-0 transition-opacity hover:bg-slate-200 hover:text-slate-700 group-hover:opacity-100 focus:opacity-100 print:hidden dark:hover:bg-slate-700 dark:hover:text-slate-100"
                      >
                        <MoreVertical size={13} />
                      </button>
                    </div>

                    {openMenu === column.key && (
                      <div
                        onPointerDown={(event) => event.stopPropagation()}
                        className="absolute right-0 z-30 mt-1 w-44 rounded-xl border border-slate-200 bg-white p-1 text-left text-[11px] font-medium normal-case tracking-normal shadow-xl dark:border-slate-700 dark:bg-slate-900"
                      >
                        {column.sort && (
                          <>
                            <button
                              type="button"
                              onClick={() => { applySort(column.sort!, 'asc'); setOpenMenu(null); }}
                              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              <ChevronUp size={13} /> Ordenar ascendente
                            </button>
                            <button
                              type="button"
                              onClick={() => { applySort(column.sort!, 'desc'); setOpenMenu(null); }}
                              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800"
                            >
                              <ChevronDown size={13} /> Ordenar descendente
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => { setHiddenCols((prev) => [...prev, column.key]); setOpenMenu(null); }}
                          className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          <EyeOff size={13} /> Ocultar columna
                        </button>
                      </div>
                    )}

                    <span
                      onPointerDown={(event) => startResize(event, column.key)}
                      className="absolute right-0 top-0 z-10 flex h-full w-2 cursor-col-resize items-center justify-center hover:bg-emerald-200/60 print:hidden dark:hover:bg-emerald-800/40"
                      aria-hidden
                    >
                      <GripVertical size={10} className="text-slate-300 opacity-0 group-hover:opacity-100 dark:text-slate-600" />
                    </span>
                  </th>
                ))}
                <th className="wo-print-col-date hidden print:table-cell print:px-0.5 print:py-0.5">Sol.</th>
                <th className="wo-print-col-date hidden print:table-cell print:px-0.5 print:py-0.5">Ini.</th>
                <th className="wo-print-col-date hidden print:table-cell print:px-0.5 print:py-0.5">Fin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50 print:divide-slate-300">
              {sortedWorkOrders.map((wo) => {
                const rowPhotoUrl = wo.request_image_url || wo.before_image_url;
                const comment = commentPreview(wo);
                return (
                <tr
                  key={wo.id} 
                  onClick={() => { setOpeningId(wo.id); onRowClick?.(wo); }}
                  onContextMenu={(e) => { e.preventDefault(); setCtxMenu({ x: e.clientX, y: e.clientY, wo }); }}
                  className={`hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer group print:break-inside-avoid ${
                    rowPhotoUrl ? 'wo-photo-row' : ''
                  }`}
                  style={rowPhotoUrl
                    ? ({ '--wo-photo-url': `url("${mediaUrl(rowPhotoUrl)}")` } as React.CSSProperties)
                    : undefined}
                >
                  <td className={`${colClass('folio')} wo-print-col-orden px-6 py-4 print:px-0.5 print:py-0.5 align-top print:align-top whitespace-nowrap`}>
                    <div className="flex flex-col gap-1.5 print:gap-0 items-start">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="bg-slate-800 dark:bg-slate-700 text-white px-2.5 py-1 print:px-0.5 print:py-0 rounded-md print:rounded-sm text-xs print:text-[7.5px] font-bold tracking-wide print:tracking-normal">
                          {formatWorkOrderFolio(wo.folio)}
                        </span>
                        {(wo as any).approval_status === 'PENDIENTE' && (
                          <span
                            className="rounded-full border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200 print:hidden"
                            title="Requiere aprobación"
                          >
                            Por aprobar
                          </span>
                        )}
                        {(wo.reopen_count ?? 0) > 0 && (
                          <span
                            className="rounded-full border border-orange-300 bg-orange-50 px-1.5 py-0.5 text-[10px] font-bold text-orange-800 dark:border-orange-700 dark:bg-orange-950/40 dark:text-orange-200 print:hidden"
                            title={wo.reopen_reason ? `Reabierta. Motivo: ${wo.reopen_reason}` : 'Reabierta'}
                          >
                            Reabierta
                          </span>
                        )}
                        {wo.has_updates && openingId !== wo.id && (
                          <span
                            className="relative inline-flex h-2.5 w-2.5 print:hidden"
                            title="Cambios sin revisar"
                            aria-label="Cambios sin revisar"
                          >
                            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-40" />
                            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
                          </span>
                        )}
                      </span>
                      {rowPhotoUrl && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full border border-emerald-200/80 bg-white/90 px-2 py-0.5 text-[10px] font-bold text-emerald-700 backdrop-blur-sm dark:border-emerald-800 dark:bg-slate-900/85 dark:text-emerald-300 print:hidden"
                          title="Incluye foto de la solicitud"
                          aria-label="Incluye foto de la solicitud"
                        >
                          <Camera size={11} /> Foto
                        </span>
                      )}
                      {comment && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full border border-sky-200/90 bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-800 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-200 print:hidden"
                          title={`${comment.n} comentario${comment.n === 1 ? '' : 's'}`}
                        >
                          <MessageSquare size={11} />
                          {comment.n}
                        </span>
                      )}
                      {wo.priority === 'URGENTE' && (
                        <span className="bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 px-2 py-0.5 rounded text-[10px] font-bold border border-red-100 dark:border-red-800 uppercase tracking-widest flex items-center gap-1 print:hidden">
                          <AlertCircle size={10} /> Urgente
                        </span>
                      )}
                      <span className="print:hidden"><SlaBadge sla={wo.sla} compact /></span>
                    </div>
                  </td>
                  <td className={`${colClass('asset')} wo-print-col-failure px-6 py-4 print:px-0.5 print:py-0.5 align-top`}>
                    <div className="flex flex-col gap-1 mb-2 print:gap-0 print:mb-0">
                      <div className="font-bold text-slate-900 dark:text-slate-100 text-sm print:text-[8px] print:font-semibold print:leading-snug group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                        <span className="print:hidden">{wo.title}</span>
                        <span className="hidden print:inline wo-print-failure">
                          {(wo.description?.trim() || wo.title || '').trim()}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-xs print:text-[7.5px] print:gap-1 text-slate-500 dark:text-slate-400 print:leading-snug">
                        <span className="font-semibold truncate max-w-[28ch] print:max-w-none wo-print-asset">{wo.asset.name}</span>
                        {wo.zone?.name && (
                          <>
                            <span className="w-1 h-1 rounded-full bg-slate-300 dark:bg-slate-600 print:hidden" />
                            <span className="flex items-center gap-1 print:hidden"><MapPin size={10}/> {wo.zone.name}</span>
                          </>
                        )}
                      </div>
                      {comment && (
                        <div className="mt-1 print:hidden">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-sky-700/80 dark:text-sky-400/80">
                            Comentarios ({comment.n})…
                          </p>
                          <p className="mt-0.5 flex items-start gap-1 text-[11px] text-sky-800 dark:text-sky-300 line-clamp-1">
                            <MessageSquare size={11} className="mt-0.5 shrink-0 opacity-70" />
                            <span>
                              <span className="font-semibold">{comment.author}:</span> {comment.text}
                            </span>
                          </p>
                        </div>
                      )}
                    </div>
                  </td>
                  <td className={`${colClass('techs')} px-6 py-4 align-top print:hidden`}>
                    {wo.assigned_technicians && wo.assigned_technicians.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {wo.assigned_technicians.map((t) => (
                          <div key={t.id} className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 px-2 py-1 rounded-full" title={t.name}>
                            <div className="w-5 h-5 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-400 flex items-center justify-center text-[9px] font-bold shrink-0">
                              {getInitials(t.name)}
                            </div>
                            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 dark:text-slate-300">{t.name.split(' ')[0]}</span>
                          </div>
                        ))}
                      </div>
                    ) : onAssignClick ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onAssignClick(wo);
                        }}
                        className="text-xs text-amber-600 dark:text-amber-400 italic font-medium hover:underline print:pointer-events-none"
                      >
                        Sin asignar
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400 dark:text-slate-500 dark:text-slate-400 italic">Sin asignar</span>
                    )}
                  </td>
                  <td className={`${colClass('date')} px-6 py-4 print:hidden align-top whitespace-nowrap`}>
                    <div
                      className={`flex flex-col gap-1.5 ${
                        onScheduleClick
                          ? 'cursor-pointer rounded-lg -mx-1 px-1 py-0.5 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 transition-colors'
                          : ''
                      }`}
                      onClick={onScheduleClick ? (e) => {
                        e.stopPropagation();
                        onScheduleClick(wo);
                      } : undefined}
                      role={onScheduleClick ? 'button' : undefined}
                      tabIndex={onScheduleClick ? 0 : undefined}
                      onKeyDown={onScheduleClick ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          onScheduleClick(wo);
                        }
                      } : undefined}
                      title={onScheduleClick ? 'Agendar en calendario' : undefined}
                    >
                      <div className="flex items-center gap-1.5 text-xs">
                        <Calendar size={12} className={onScheduleClick ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'} />
                        <span className="text-slate-700 dark:text-slate-200 dark:text-slate-300">
                          {wo.scheduled_date ? formatFriendlyDate(wo.scheduled_date) : '-'}
                        </span>
                      </div>
                      {wo.due_date && (
                        <div className={`flex items-center gap-1.5 text-xs ${new Date(wo.due_date) < new Date() && wo.status !== 'FINALIZADO' ? 'text-red-600 dark:text-red-400 font-medium' : 'text-slate-500 dark:text-slate-400'}`}>
                          <AlertCircle size={12} />
                          <span>Límite: {formatFriendlyDate(wo.due_date)}</span>
                        </div>
                      )}
                    </div>
                  </td>
                  <td className="wo-print-col-date hidden print:table-cell print:px-0.5 print:py-0.5 align-top whitespace-nowrap print:text-[7.5px]">
                    {formatPrintDate(wo.created_at)}
                  </td>
                  <td className="wo-print-col-date hidden print:table-cell print:px-0.5 print:py-0.5 align-top whitespace-nowrap print:text-[7.5px]">
                    {formatPrintDate(wo.started_at)}
                  </td>
                  <td className="wo-print-col-date hidden print:table-cell print:px-0.5 print:py-0.5 align-top whitespace-nowrap print:text-[7.5px]">
                    {formatPrintDate(wo.completed_at)}
                  </td>
                  <td className={`${colClass('status')} wo-print-col-status px-6 py-4 print:px-0.5 print:py-0.5 align-top text-right print:text-left whitespace-nowrap`}>
                    {getStatusBadge(wo.status)}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          title={formatWorkOrderFolio(ctxMenu.wo.folio)}
          onClose={() => setCtxMenu(null)}
          actions={[
            ...(onRowClick ? [{ key: 'open', label: 'Ver detalle', icon: <Eye size={15} />, onClick: () => onRowClick(ctxMenu.wo) }] : []),
            ...(onAssignClick ? [{ key: 'assign', label: 'Asignar técnicos', icon: <User size={15} />, onClick: () => onAssignClick(ctxMenu.wo) }] : []),
            ...(onScheduleClick ? [{ key: 'schedule', label: 'Agendar en calendario', icon: <Calendar size={15} />, onClick: () => onScheduleClick(ctxMenu.wo) }] : []),
            ...(onDelete ? [{ key: 'delete', label: 'Eliminar', icon: <Trash2 size={15} />, danger: true, onClick: () => onDelete(ctxMenu.wo) }] : []),
          ]}
        />
      )}
    </div>
  );
};