import { useState, useEffect, lazy, Suspense } from 'react';
import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { sendHeartbeat, getUsers } from '../api/users';
import { Menu, Wifi, WifiOff, Info, Search, Wrench, Sparkles } from 'lucide-react';
import { NotificationsBell } from './NotificationsBell';
import { PlantClock } from './PlantClock';
import { APP_VERSION } from '../version';
import { OfflineBanner } from './OfflineBanner';
import { GlobalSearchModal, GlobalSearchTrigger } from './GlobalSearchModal';
import { TechnicianBottomNav } from './TechnicianBottomNav';
import { useTechnicianMobileShell } from '../hooks/useTechnicianMobileShell';
import { UpdateBanner } from './UpdateBanner';
import { ChatMessageToast } from './ChatMessageToast';
import { useChatDeliveryAck } from '../hooks/useChatDeliveryAck';
import { useMaintenance } from '../context/MaintenanceContext';
import { useAuth } from '../context/AuthContext';
import { warmOfflineReads } from '../utils/offlineWarmup';
import { isFeatureEnabled, moduleForPath } from '../api/features';
import { useFeatureFlags } from '../hooks/useFeatures';
import { ModuleDisabledNotice } from './ModuleDisabledNotice';

// Carga bajo demanda: el panel del asistente (react-markdown) y la ventana
// de versión (historial de cambios) no se descargan en la primera carga.
const AIAssistantDrawer = lazy(() =>
  import('./AIAssistantDrawer').then((m) => ({ default: m.AIAssistantDrawer }))
);
const VersionModal = lazy(() =>
  import('./VersionModal').then((m) => ({ default: m.VersionModal }))
);

export const Layout = ({ children }: { children: ReactNode }) => {
  const location = useLocation();
  const isTechMobileShell = useTechnicianMobileShell();
  const { user } = useAuth();
  useChatDeliveryAck();
  const { isMaintenance } = useMaintenance();
  // Módulo apagado en Configuración → Características: su página no se abre ni por enlace directo.
  const { flags: featureFlags, loaded: featuresLoaded } = useFeatureFlags();
  const currentModule = moduleForPath(location.pathname);
  const disabledModule = featuresLoaded && currentModule && !isFeatureEnabled(featureFlags, location.pathname) ? currentModule : null;
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isVersionModalOpen, setIsVersionModalOpen] = useState(false);
  const [isAIOpen, setIsAIOpen] = useState(false);
  const isWidePage = location.pathname.startsWith('/inventory')
    || location.pathname.startsWith('/calendar')
    || location.pathname.startsWith('/roster')
    || location.pathname.startsWith('/users')
    || location.pathname.startsWith('/work-orders')
    || location.pathname.startsWith('/assets')
    || location.pathname.startsWith('/files');

  useEffect(() => {
    // Prefetch personal para asignación OT offline (caché en localStorage).
    if (navigator.onLine) {
      getUsers().catch(() => {});
    }
  }, []);

  // Técnicos: dejar listas «Mis Órdenes» y su detalle para trabajar sin señal (al entrar y
  // cada vez que vuelve la conexión; como mucho una pasada cada 20 min).
  const isTechnician = user?.role === 'TECNICO';
  useEffect(() => {
    if (!isTechnician) return;
    const warm = () => void warmOfflineReads();
    // Al volver la señal se refresca ya (después de enviar lo pendiente), sin esperar los 20 min.
    const onOnline = () => setTimeout(() => void warmOfflineReads(true), 8000);
    const first = setTimeout(warm, 4000);
    window.addEventListener('online', onOnline);
    return () => {
      clearTimeout(first);
      window.removeEventListener('online', onOnline);
    };
  }, [isTechnician]);

  useEffect(() => {
    const beat = () => {
      if (navigator.onLine) {
        sendHeartbeat(location.pathname).catch(console.error);
      }
    };

    beat();

    const interval = setInterval(beat, 30 * 1000);

    const handleOnline = () => {
      setIsOnline(true);
      setIsSyncing(true);
      beat();
      setTimeout(() => setIsSyncing(false), 3000);
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      clearInterval(interval);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [location.pathname]);

  return (
    <div className="flex min-h-screen bg-surface-muted text-fg transition-colors duration-200">
      {isSidebarOpen && (
        <div
          className="fixed inset-0 bg-slate-950/60 z-[45] md:hidden"
          onClick={() => setIsSidebarOpen(false)}
        ></div>
      )}

      <header className="print:hidden fixed top-0 left-0 right-0 h-14 bg-slate-900 dark:bg-slate-950 text-white flex items-center justify-between gap-2 px-3 z-30 md:hidden border-b border-slate-800 dark:border-slate-900 transition-colors duration-200">
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setIsSidebarOpen(true)}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors shrink-0"
            title="Abrir menú"
          >
            <Menu size={20} />
          </button>
          <span className="font-bold text-lg tracking-tight whitespace-nowrap">
            {isTechMobileShell && user?.role === 'TECNICO' ? 'Mis tareas' : 'Manvik'}
          </span>
        </div>
        <div className="flex items-center gap-1 min-w-0">
          <PlantClock
            className="rounded-full bg-slate-800/80 px-2 py-1 text-[11px] font-semibold text-emerald-200"
            withIcon={false}
            hideLabel
          />
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event('open-global-search'))}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors"
            title="Buscar (Ctrl+K)"
            aria-label="Búsqueda global"
          >
            <Search size={18} />
          </button>
          <button
            type="button"
            onClick={() => setIsVersionModalOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1.5 text-xs font-bold text-emerald-300 bg-emerald-400/10 hover:bg-emerald-400/20 transition-colors"
            title="Versión, novedades y manual"
            aria-label="Abrir información de versión"
          >
            <Info size={14} />
            <span className="hidden sm:inline">v{APP_VERSION}</span>
          </button>
          <NotificationsBell />
          {isOnline ? (
            <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-400 bg-emerald-400/10 px-2 py-1 rounded-full" title="Conectado a Internet">
              <Wifi size={14} />
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-xs font-medium text-red-400 bg-red-400/10 px-2 py-1 rounded-full animate-pulse" title="Sin Conexión">
              <WifiOff size={14} />
              Offline
            </div>
          )}
        </div>
      </header>

      <Sidebar isOpen={isSidebarOpen} onClose={() => setIsSidebarOpen(false)} />
      <div
        className={`flex-1 md:ml-64 p-4 md:p-8 overflow-y-auto h-screen pt-[4.5rem] md:pt-8 relative print:ml-0 print:p-0 print:h-auto print:overflow-visible print:pt-0 ${
          // Espacio libre al final: que el botón de IA (y el menú inferior) no tape lo último de la página.
          isTechMobileShell ? 'pb-40' : 'pb-24 md:pb-8'
        }`}
      >
        {isMaintenance && (
          <div className="sticky top-0 z-30 mb-4 flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-white shadow-md print:hidden">
            <Wrench size={16} className="shrink-0" />
            <span className="text-sm font-semibold text-center">
              El servidor está en mantenimiento. Puedes seguir navegando, pero no se pueden hacer cambios.
            </span>
          </div>
        )}
        <div className="flex md:hidden justify-end mb-3 print:hidden">
          <OfflineBanner />
        </div>

        <div className="hidden md:flex justify-end items-center gap-4 mb-6 z-20 print:hidden">
          <GlobalSearchTrigger />
          <div className="bg-white dark:bg-slate-800 rounded-full shadow-sm border border-slate-100 dark:border-slate-700 transition-colors duration-200">
            <NotificationsBell />
          </div>
          <OfflineBanner />
          {isOnline && isSyncing && (
            <div className="flex items-center gap-2 px-3 py-1.5 bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800 rounded-full shadow-sm text-sm font-medium animate-pulse">
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600 dark:border-blue-400"></div>
              Sincronizando...
            </div>
          )}
        </div>

        <div
          key={location.pathname}
          className={`page-enter ${isWidePage ? 'max-w-none' : 'max-w-6xl mx-auto'}`}
        >
          {disabledModule ? <ModuleDisabledNotice label={disabledModule.label} /> : children}
        </div>
      </div>

      {isTechMobileShell && <TechnicianBottomNav />}

      {featureFlags.messages !== false && <ChatMessageToast />}
      {!isAIOpen && (
        <button
          type="button"
          onClick={() => setIsAIOpen(true)}
          className={`fixed ${isTechMobileShell ? 'bottom-24' : 'bottom-5'} right-3 z-40 inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-emerald-600 to-teal-600 p-2.5 opacity-90 sm:px-4 sm:py-3 sm:opacity-100 text-sm font-black text-white shadow-lg shadow-emerald-900/25 transition hover:-translate-y-0.5 hover:shadow-xl focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-400/40 md:bottom-6 md:right-6 print:hidden`}
          aria-label="Abrir asistente Manvik AI"
          title="Abrir asistente Manvik AI"
        >
          <Sparkles size={18} />
          <span className="hidden sm:inline">Asistente IA</span>
        </button>
      )}
      {isAIOpen && (
        <Suspense fallback={null}>
          <AIAssistantDrawer isOpen={isAIOpen} onClose={() => setIsAIOpen(false)} />
        </Suspense>
      )}
      <UpdateBanner />
      <GlobalSearchModal />
      {isVersionModalOpen && (
        <Suspense fallback={null}>
          <VersionModal
            isOpen={isVersionModalOpen}
            onClose={() => setIsVersionModalOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
};
