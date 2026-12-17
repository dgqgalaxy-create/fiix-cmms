import { LayoutDashboard, LogOut, Users, X, Package, CalendarClock, ShoppingCart, Info, Settings, Calendar, ClipboardCheck, Moon, Sun, GripVertical, Settings2, KeyRound, Check, Home, Smartphone, StickyNote, MessageSquare, ChevronDown, FolderOpen, BarChart3, Languages, Factory } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nProvider';
import { getFeatures, isFeatureEnabled } from '../api/features';
import { useTheme } from '../context/ThemeContext';
import { APP_VERSION } from '../version';
import { PlantClock } from './PlantClock';
import { OnlineUsersBadge } from './common/OnlineUsersBadge';
import { BackupStatusBadge } from './system/BackupStatusBadge';
import { MySessionsModal } from './security/MySessionsModal';
import { updateMyPreferences } from '../api/users';
import { canUseTechnicianMobileUi, isTechnicianMobileUiPrefOn, useTechnicianMobileShell } from '../hooks/useTechnicianMobileShell';
import { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import type { ReactElement } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { getNotesSummary } from '../api/notes';
import { getChatUnreadSummary } from '../api/chat';
import { useSocketRefresh } from '../hooks/useSocketRefresh';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useBranding } from '../context/BrandingContext';

// Carga bajo demanda: la ventana de versión (historial de cambios) no se
// descarga en la primera carga; solo al tocar la versión en el pie del menú.
const VersionModal = lazy(() =>
  import('./VersionModal').then((m) => ({ default: m.VersionModal }))
);

interface NavChild {
  name: string;
  to: string;
}

interface NavItem {
  name: string;
  path: string;
  icon: ReactElement;
  badge?: number;
  /** Submódulos que se despliegan en la misma barra lateral. */
  children?: NavChild[];
  /** Otras rutas en las que el módulo se marca como activo (p. ej. pestañas de Informes). */
  alsoActive?: string[];
  /** Ruta a la que lleva el enlace, si no es `path` (que sigue siendo el id del módulo). */
  to?: string;
  /** Grupo sin página propia: abre su primer submódulo visible y se oculta si no tiene ninguno. */
  virtual?: boolean;
}

const SortableNavItem = ({
  item,
  isActive,
  isEditMode,
  onClose,
  expanded,
  onToggle,
}: {
  item: NavItem;
  isActive: boolean;
  isEditMode: boolean;
  onClose: () => void;
  expanded?: boolean;
  onToggle?: () => void;
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.path });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 10 : 1,
  };

  const badgeEl =
    item.badge && item.badge > 0 ? (
      <span className="ml-auto shrink-0 rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-white min-w-[1.25rem] text-center">
        {item.badge > 99 ? '99+' : item.badge}
      </span>
    ) : null;

  return (
    <div ref={setNodeRef} style={style} className={`flex items-center gap-2 ${isDragging ? 'opacity-50' : ''}`}>
      {isEditMode ? (
        <div 
          className="flex items-center gap-2 px-3 py-1.5 rounded-lg transition-colors font-medium text-sm bg-slate-800/40 hover:bg-slate-800 text-slate-300 w-full cursor-grab border border-dashed border-slate-700/50"
          {...attributes} 
          {...listeners}
        >
          <GripVertical size={14} className="text-slate-500 shrink-0" />
          {item.icon}
          <span className="truncate flex-1">{item.name}</span>
          {badgeEl}
        </div>
      ) : (
        <Link
          to={item.to ?? item.path}
          onClick={onClose}
          className={`relative flex-1 flex items-center gap-2 px-3 py-1.5 rounded-lg transition-all duration-200 font-medium text-sm ${
            isActive
              ? 'bg-emerald-600/20 text-emerald-400 shadow-[inset_0_0_0_1px_rgba(16,185,129,0.25)]'
              : 'hover:bg-slate-800 hover:text-white hover:translate-x-0.5'
          }`}
        >
          {item.icon}
          <span className="truncate flex-1">{item.name}</span>
          {badgeEl}
        </Link>
      )}

      {!isEditMode && onToggle && (
        <button
          type="button"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onToggle();
          }}
          aria-expanded={Boolean(expanded)}
          aria-label={expanded ? `Contraer ${item.name}` : `Expandir ${item.name}`}
          title={expanded ? `Contraer ${item.name}` : `Expandir ${item.name}`}
          className="shrink-0 rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
        >
          <ChevronDown size={14} className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </button>
      )}
    </div>
  );
};

export const Sidebar = ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) => {
  const location = useLocation();
  const { user, logout, hasPermission, updateUserPreferences } = useAuth();
  const { companyName, logoSrc } = useBranding();
  const { theme, setTheme } = useTheme();
  const isTechMobileShell = useTechnicianMobileShell();
  const [isVersionModalOpen, setIsVersionModalOpen] = useState(false);
  const [isSessionsOpen, setIsSessionsOpen] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [orderedItems, setOrderedItems] = useState<NavItem[]>([]);
  const { t, language, setLanguage } = useI18n();
  const [languageBusy, setLanguageBusy] = useState(false);
  /** Idioma propio de esta persona (no cambia el de los demás). */
  const toggleLanguage = async () => {
    const next = language === 'en' ? 'es' : 'en';
    setLanguageBusy(true);
    try {
      await updateMyPreferences({ language: next });
      setLanguage(next);
      window.location.reload();
    } catch {
      setLanguageBusy(false);
    }
  };
  const [notesBadge, setNotesBadge] = useState(0);
  const [chatBadge, setChatBadge] = useState(0);
  /** Grupos desplegables de la barra lateral (por ruta del módulo padre). */
  const [features, setFeatures] = useState<Record<string, boolean>>({});
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  // Características activas: los módulos desactivados no aparecen en el menú.
  useEffect(() => {
    void getFeatures().then(setFeatures);
  }, []);

  const toggleGroup = (path: string) =>
    setExpandedGroups((prev) => ({ ...prev, [path]: !prev[path] }));

  /** Al entrar al módulo, su grupo se abre solo. */
  useEffect(() => {
    const open = (group: string) => setExpandedGroups((prev) => (prev[group] ? prev : { ...prev, [group]: true }));
    const at = (...paths: string[]) => paths.some((p) => location.pathname.startsWith(p));
    if (at('/inventory', '/kits')) open('/inventory');
    if (at('/assets', '/meters')) open('/assets');
    if (at('/calendar', '/roster', '/maintenance-plans', '/workload')) open('/planning');
    if (location.pathname.startsWith('/stats')) {
      setExpandedGroups((prev) => (prev['/stats'] ? prev : { ...prev, '/stats': true }));
    }
    if (location.pathname.startsWith('/users') || location.pathname.startsWith('/crews')) {
      setExpandedGroups((prev) => (prev['/users'] ? prev : { ...prev, '/users': true }));
    }
  }, [location.pathname]);

  const refreshNotesBadge = useCallback(async () => {
    try {
      const s = await getNotesSummary();
      setNotesBadge(s.open_tasks_assigned + s.open_notes + (s.unread_announcements || 0));
    } catch {
      /* ignore */
    }
  }, []);

  const refreshChatBadge = useCallback(async () => {
    try {
      const s = await getChatUnreadSummary();
      setChatBadge(s.unread_total || 0);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    refreshNotesBadge();
    refreshChatBadge();
  }, [refreshNotesBadge, refreshChatBadge, user?.id]);

  useSocketRefresh('refresh_notes', refreshNotesBadge);
  useSocketRefresh(['refresh_chat', 'chat_message'], refreshChatBadge);

  useEffect(() => {
    const availableItems: NavItem[] = [
      { name: t('nav.home'), path: '/home', icon: <Home size={16} /> },
      { name: t('nav.work_orders'), path: '/dashboard', icon: <LayoutDashboard size={16} /> },
      {
        name: t('nav.reports'),
        path: '/weekly-report',
        icon: <Calendar size={16} />,
        // Diario, semanal, mensual e histórico se eligen con las pestañas de la página;
        // abre en Diario, la primera pestaña.
        to: '/daily-report',
        alsoActive: ['/daily-report'],
      },
      { name: t('nav.messages'), path: '/messages', icon: <MessageSquare size={16} />, badge: chatBadge },
      { name: t('nav.notes'), path: '/notes', icon: <StickyNote size={16} />, badge: notesBadge },
      {
        name: t('nav.inventory'),
        path: '/inventory',
        icon: <Package size={16} />,
        children: [
          { name: t('nav.inventory.movements'), to: '/inventory?tab=transactions' },
          { name: t('nav.inventory.parts'), to: '/inventory?tab=items' },
          { name: t('nav.inventory.categories'), to: '/inventory?tab=categories' },
          { name: t('nav.inventory.locations'), to: '/inventory?tab=locations' },
          { name: t('nav.inventory.vendors'), to: '/inventory?tab=vendors' },
          ...(user?.role !== 'OBSERVADOR' ? [{ name: 'Conteos físicos', to: '/inventory/counts' }] : []),
          ...(hasPermission('MANAGE_INVENTORY') ? [{ name: 'Revisión de inventario', to: '/inventory/review' }] : []),
          ...(user?.role === 'ADMINISTRADOR' ? [{ name: 'Registro de salidas', to: '/inventory/compliance' }] : []),
          { name: t('nav.inventory.kits'), to: '/kits' },
        ],
      },
      {
        // Activos: los equipos, sus medidores y las zonas donde están.
        name: t('nav.inventory.assets'),
        path: '/assets',
        icon: <Factory size={16} />,
        children: [
          { name: 'Equipos', to: '/assets' },
          { name: t('nav.meters'), to: '/meters' },
          { name: 'Zonas', to: '/assets?manageZones=1' },
        ],
      },
      { name: t('nav.files'), path: '/files', icon: <FolderOpen size={16} /> },
      {
        name: t('nav.statistics'),
        path: '/stats',
        icon: <BarChart3 size={16} />,
        children: [
          { name: t('nav.stats.orders'), to: '/stats/orders' },
          { name: t('nav.stats.assets'), to: '/stats/assets' },
          { name: t('nav.stats.parts'), to: '/stats/parts' },
          { name: t('nav.stats.requests'), to: '/stats/requests' },
          { name: t('nav.stats.costs'), to: '/stats/costs' },
          { name: t('nav.stats.kpis'), to: '/stats/kpis' },
          { name: 'Desempeño del equipo', to: '/stats/team' },
        ],
      },
      { name: t('nav.checklist'), path: '/checklists', icon: <ClipboardCheck size={16} /> },
      {
        // Planeación: qué se hace, cuándo y quién está disponible.
        name: 'Planeación',
        path: '/planning',
        icon: <CalendarClock size={16} />,
        virtual: true,
        children: [
          { name: t('nav.calendar'), to: '/calendar' },
          ...(hasPermission('MANAGE_MAINTENANCE_PLANS') ? [{ name: t('nav.plans'), to: '/maintenance-plans' }] : []),
          { name: 'Carga de trabajo', to: '/workload' },
          { name: t('nav.schedule'), to: '/roster' },
        ],
      },
    ];

    if (hasPermission('MANAGE_PURCHASES')) {
      availableItems.push({ name: t('nav.purchases'), path: '/purchase-orders', icon: <ShoppingCart size={16} /> });
    }
    if (hasPermission('MANAGE_USERS')) {
      availableItems.push({
        name: t('nav.personnel'),
        path: '/users',
        icon: <Users size={16} />,
        children: [
          { name: t('nav.personnel.directory'), to: '/users' },
          { name: t('nav.personnel.crews'), to: '/crews' },
          { name: t('nav.personnel.contractors'), to: '/contractors' },
        ],
      });
    }
    if (hasPermission('VIEW_SETTINGS')) {
      availableItems.push({ name: t('nav.settings'), path: '/settings', icon: <Settings size={16} /> });
    }

    // Con barra inferior móvil, no repetir atajos que ya están abajo. Los grupos con
    // submódulos (Inventario: Conteos, Revisión, Kits, Activos…) sí se quedan: la barra
    // inferior solo abre la página principal y sin el grupo esos accesos se perdían.
    const bottomNavPaths = new Set(['/home', '/dashboard', '/messages', '/inventory']);
    // Características desactivadas en Configuración → no se muestran.
    const featureItems = availableItems
      .filter((item) => isFeatureEnabled(features, item.path))
      .flatMap((item): NavItem[] => {
        if (!item.virtual) return [item];
        const children = (item.children ?? []).filter((child) => isFeatureEnabled(features, child.to.split('?')[0]));
        return children.length ? [{ ...item, children, to: children[0].to }] : [];
      });
    const menuItems = isTechMobileShell
      ? featureItems.filter((item) => !bottomNavPaths.has(item.path) || (item.children?.length ?? 0) > 0)
      : featureItems;

    // Apply saved order
    const rawOrder = user?.preferences?.sidebarOrder;
    const savedOrder: string[] = Array.isArray(rawOrder) ? rawOrder.filter((p): p is string => typeof p === 'string') : [];
    const ordered: NavItem[] = [];
    
    // Add items that are in savedOrder
    savedOrder.forEach(path => {
      const found = menuItems.find(item => item.path === path);
      if (found) {
        ordered.push(found);
      }
    });

    // Módulos que no están en el orden guardado (nuevos o reagrupados): van justo después
    // del módulo que los precede en el orden de fábrica, no al final del menú.
    menuItems.forEach((item, index) => {
      if (ordered.find(o => o.path === item.path)) return;
      // Nuevo módulo Inicio: colocarlo al inicio aunque el usuario tenga un orden guardado
      if (item.path === '/home') {
        ordered.unshift(item);
        return;
      }
      const previous = menuItems.slice(0, index).reverse().find((candidate) => ordered.some((o) => o.path === candidate.path));
      const at = previous ? ordered.findIndex((o) => o.path === previous.path) + 1 : 0;
      ordered.splice(at, 0, item);
    });

    setOrderedItems(ordered);
  }, [user, hasPermission, notesBadge, chatBadge, isTechMobileShell, features]);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 5,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      setOrderedItems((items) => {
        const oldIndex = items.findIndex((i) => i.path === active.id);
        const newIndex = items.findIndex((i) => i.path === over.id);
        return arrayMove(items, oldIndex, newIndex);
      });
    }
  };

  const toggleEditMode = async () => {
    if (isEditMode) {
      // Save
      const newOrder = orderedItems.map(i => i.path);
      const newPreferences = { ...(user?.preferences || {}), sidebarOrder: newOrder };
      try {
        await updateMyPreferences(newPreferences);
        updateUserPreferences(newPreferences);
      } catch (e) {
        console.error("Error saving preferences", e);
      }
    }
    setIsEditMode(!isEditMode);
  };

  const techMobileUiOn = isTechnicianMobileUiPrefOn(user);

  const toggleTechnicianMobileUi = async () => {
    if (!canUseTechnicianMobileUi(user?.role)) return;
    const next = !techMobileUiOn;
    const newPreferences = {
      ...(user?.preferences || {}),
      use_technician_mobile_ui: next,
    };
    try {
      await updateMyPreferences(newPreferences);
      updateUserPreferences(newPreferences);
    } catch (e) {
      console.error('Error saving mobile UI preference', e);
    }
  };

  return (
    <>
      <aside
        className={`print:hidden w-64 bg-slate-900 dark:bg-slate-950 text-slate-300 flex flex-col h-screen max-h-dvh fixed top-0 left-0 z-50 transition-transform duration-300 ease-in-out md:translate-x-0 border-r border-transparent dark:border-slate-800 overflow-y-auto overscroll-contain md:overflow-hidden ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="px-3 pt-3 pb-2 flex flex-col items-center justify-center border-b border-slate-800 relative shrink-0">
          <div className="flex flex-col items-center gap-1">
            {logoSrc ? (
              <div className="rounded-lg bg-white px-2 py-1">
                <img src={logoSrc} alt={companyName ?? 'Logo de la empresa'} className="h-9 max-w-[12rem] object-contain" />
              </div>
            ) : companyName ? (
              <span className="max-w-[14rem] truncate text-sm font-bold text-white">{companyName}</span>
            ) : null}
            <span className="flex items-center gap-1.5 font-bold text-sm text-slate-300 tracking-widest uppercase">
              <img src="/favicon.svg" alt="" className="h-4 w-4" />
              Manvik
            </span>
          </div>
          <button onClick={onClose} className="md:hidden absolute top-2 right-2 p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors" title="Cerrar menú">
            <X size={18} />
          </button>
        </div>

        <div className="px-3 pt-2 pb-1 flex justify-end shrink-0">
          <button 
            onClick={toggleEditMode}
            className={`flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-md transition-colors ${
              isEditMode ? 'bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/30' : 'text-slate-500 hover:text-slate-300 hover:bg-slate-800'
            }`}
            title={isEditMode ? "Guardar orden" : "Reorganizar menú"}
          >
            {isEditMode ? (
              <><Check size={12} /> Listo</>
            ) : (
              <><Settings2 size={12} /> Reorganizar</>
            )}
          </button>
        </div>

        {/* En celular todo el menú se desplaza junto (el pie ya no deja la lista en una franja). */}
        <nav className="shrink-0 px-2.5 pb-3 space-y-0.5 md:flex-1 md:shrink md:overflow-y-auto md:min-h-0">
          <DndContext 
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext 
              items={orderedItems.map(i => i.path)}
              strategy={verticalListSortingStrategy}
            >
              {orderedItems.map((item) => {
                // Los hijos también respetan las características desactivadas.
                const visibleChildren = (item.children || []).filter((child) => isFeatureEnabled(features, child.to.split('?')[0]));
                const hasChildren = visibleChildren.length > 0;
                const isExpanded = !isEditMode && hasChildren && Boolean(expandedGroups[item.path]);
                const childPaths = visibleChildren.map((c) => c.to.split('?')[0]);
                const isActive = location.pathname === item.path || [...childPaths, ...(item.alsoActive ?? [])].some((p) => location.pathname === p || location.pathname.startsWith(`${p}/`));
                const currentTab = new URLSearchParams(location.search).get('tab') || 'items';
                // Submódulo activo: el que coincide con la ruta y con más parámetros (?tab=, ?manageZones=…).
                const childMatch = (to: string): number => {
                  const [path, query] = to.split('?');
                  const pathOk = path === '/inventory/counts' ? location.pathname.startsWith(path) : path === location.pathname;
                  if (!pathOk) return -1;
                  const params = [...new URLSearchParams(query ?? '').entries()];
                  const current = new URLSearchParams(location.search);
                  const ok = params.every(([key, value]) => (key === 'tab' ? currentTab : current.get(key)) === value);
                  return ok ? params.length : -1;
                };
                const bestChild = visibleChildren.reduce<{ to: string; score: number } | null>((best, child) => {
                  const score = childMatch(child.to);
                  return score >= 0 && (!best || score > best.score) ? { to: child.to, score } : best;
                }, null);
                const isChildActive = (to: string) => bestChild?.to === to;
                return (
                  <div key={item.path}>
                    <SortableNavItem
                      item={item}
                      isActive={isActive}
                      isEditMode={isEditMode}
                      onClose={onClose}
                      expanded={isExpanded}
                      onToggle={hasChildren && !isEditMode ? () => toggleGroup(item.path) : undefined}
                    />
                    {isExpanded && visibleChildren.length > 0 && (
                      <div className="mt-0.5 space-y-0.5 pb-1 pl-7">
                        {visibleChildren.map((child) => {
                          const active = isChildActive(child.to);
                          return (
                            <Link
                              key={child.to}
                              to={child.to}
                              onClick={onClose}
                              aria-current={active ? 'page' : undefined}
                              className={`block truncate rounded-lg px-2 py-1 text-[12.5px] transition-colors ${
                                active
                                  ? 'bg-emerald-600/15 font-medium text-emerald-300'
                                  : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                              }`}
                            >
                              {child.name}
                            </Link>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </SortableContext>
          </DndContext>
        </nav>

        <div
          className={`p-2.5 border-t border-slate-800 shrink-0 md:overflow-y-auto ${
            isTechMobileShell ? 'pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))]' : ''
          }`}
        >
          <div className="px-2.5 py-2 bg-slate-800/50 rounded-xl mb-2">
            <p className="text-xs font-semibold text-white truncate">{user?.name || 'Usuario'}</p>
            <p className="text-[11px] text-blue-400 font-medium truncate">{user?.email}</p>
            <p className="text-[9px] uppercase tracking-wider text-slate-500 mt-1">{user?.role}</p>
          </div>
          
          <OnlineUsersBadge />

          {canUseTechnicianMobileUi(user?.role) && (
            <button
              type="button"
              onClick={() => void toggleTechnicianMobileUi()}
              className={`mb-2 w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                techMobileUiOn
                  ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                  : 'bg-slate-800/60 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
              }`}
              title="Preferencia de tu cuenta: interfaz móvil en celular"
            >
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <Smartphone size={14} className="shrink-0" />
                <span className="truncate text-left">Interfaz móvil</span>
              </span>
              <span
                className={`relative inline-flex h-4 w-7 flex-shrink-0 rounded-full border-2 border-transparent transition-colors ${
                  techMobileUiOn ? 'bg-emerald-500' : 'bg-slate-600'
                }`}
                aria-hidden
              >
                <span
                  className={`pointer-events-none inline-block h-3 w-3 transform rounded-full bg-white shadow transition ${
                    techMobileUiOn ? 'translate-x-3' : 'translate-x-0'
                  }`}
                />
              </span>
            </button>
          )}

          {user?.role === 'ADMINISTRADOR' && <BackupStatusBadge />}

          <div className="flex gap-1 mb-2">
            <button
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              className="flex min-w-0 items-center justify-center flex-1 gap-1 px-1 py-1.5 text-xs font-medium text-slate-400 hover:text-emerald-400 hover:bg-slate-800 rounded-lg transition-colors"
              title={theme === 'dark' ? "Cambiar a Modo Claro" : "Cambiar a Modo Oscuro"}
            >
              {theme === 'dark' ? <Sun size={15} className="shrink-0" /> : <Moon size={15} className="shrink-0" />}
              {theme === 'dark' ? 'Claro' : 'Oscuro'}
            </button>

            <button
              type="button"
              onClick={() => void toggleLanguage()}
              disabled={languageBusy}
              className="flex shrink-0 items-center justify-center gap-1 px-1.5 py-1.5 text-xs font-medium text-slate-400 hover:text-emerald-400 hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-50"
              title={language === 'en' ? 'Cambiar a español (solo para ti)' : 'Switch to English (only for you)'}
              aria-label={language === 'en' ? 'Cambiar a español' : 'Switch to English'}
            >
              <Languages size={14} className="shrink-0" />
              {language === 'en' ? 'ES' : 'EN'}
            </button>

            <button
              type="button"
              onClick={() => setIsSessionsOpen(true)}
              className="flex min-w-0 items-center justify-center flex-1 gap-1 px-1 py-1.5 text-xs font-medium text-slate-400 hover:text-emerald-400 hover:bg-slate-800 rounded-lg transition-colors"
              title="Mis sesiones: accesos recientes y cerrar sesión en otros dispositivos"
            >
              <KeyRound size={15} className="shrink-0" />
              Sesiones
            </button>

            <button 
              onClick={logout}
              className="flex min-w-0 items-center justify-center flex-1 gap-1 px-1 py-1.5 text-xs font-medium text-slate-400 hover:text-red-400 hover:bg-slate-800 rounded-lg transition-colors"
              title="Cerrar Sesión"
            >
              <LogOut size={15} className="shrink-0" />
              Salir
            </button>
          </div>
          
          <div className="mb-2 flex items-center justify-center rounded-lg border border-slate-800 bg-slate-900/60 px-2 py-1.5 text-[11px] font-semibold text-emerald-200/90">
            <PlantClock />
          </div>

          <button
            type="button"
            onClick={() => setIsVersionModalOpen(true)}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2 py-1.5 text-[11px] font-bold text-emerald-300 hover:bg-slate-800 hover:text-emerald-200 transition-colors"
            title="Versión, novedades y manual"
          >
            <Info size={12} />
            v{APP_VERSION} · Info y Manual
          </button>
        </div>
      </aside>

      {isVersionModalOpen && (
        <Suspense fallback={null}>
          <VersionModal
            isOpen={isVersionModalOpen}
            onClose={() => setIsVersionModalOpen(false)}
          />
        </Suspense>
      )}
      {isSessionsOpen && <MySessionsModal onClose={() => setIsSessionsOpen(false)} />}
    </>
  );
};
