import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useEffect, lazy, Suspense } from 'react';
import { syncOfflineQueue } from './utils/offlineSync';
import { hasSession } from './utils/sessionStore';
import { AuthProvider } from './context/AuthContext';
import { I18nProvider } from './i18n/I18nProvider';
import { ThemeProvider } from './context/ThemeContext';
import { MaintenanceProvider } from './context/MaintenanceContext';
import { BrandingProvider } from './context/BrandingContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import { Layout } from './components/Layout';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FeedbackHost } from './components/feedback/FeedbackHost';
import { Login } from './pages/Login';

const HomePage = lazy(() => import('./pages/HomePage').then((m) => ({ default: m.HomePage })));
const WeeklyReportPage = lazy(() => import('./pages/WeeklyReportPage'));
const DailyReportPage = lazy(() => import('./pages/DailyReportPage'));
const Dashboard = lazy(() => import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })));
const AssetsPage = lazy(() => import('./pages/AssetsPage').then((m) => ({ default: m.AssetsPage })));
const MetersPage = lazy(() => import('./pages/MetersPage').then((m) => ({ default: m.MetersPage })));
const FileLibraryPage = lazy(() => import('./pages/FileLibraryPage').then((m) => ({ default: m.FileLibraryPage })));
const StatsPage = lazy(() => import('./pages/StatsPage').then((m) => ({ default: m.StatsPage })));
const TeamPerformancePage = lazy(() => import('./pages/TeamPerformancePage').then((m) => ({ default: m.TeamPerformancePage })));
const InventoryCountsPage = lazy(() => import('./pages/InventoryCountsPage').then((m) => ({ default: m.InventoryCountsPage })));
const InventoryReviewPage = lazy(() => import('./pages/InventoryReviewPage').then((m) => ({ default: m.InventoryReviewPage })));
const InventoryCountDetailPage = lazy(() => import('./pages/InventoryCountDetailPage').then((m) => ({ default: m.InventoryCountDetailPage })));
const InventoryCompliancePage = lazy(() => import('./pages/InventoryCompliancePage').then((m) => ({ default: m.InventoryCompliancePage })));
const WorkloadPage = lazy(() => import('./pages/WorkloadPage').then((m) => ({ default: m.WorkloadPage })));
const UsersPage = lazy(() => import('./pages/UsersPage').then((m) => ({ default: m.UsersPage })));
const KPIPage = lazy(() => import('./pages/KPIPage').then((m) => ({ default: m.KPIPage })));
const TechnicianPerformancePage = lazy(() => import('./pages/TechnicianPerformancePage').then((m) => ({ default: m.TechnicianPerformancePage })));
const PermissionsPage = lazy(() =>
  import('./pages/PermissionsPage').then((m) => ({ default: m.PermissionsPage }))
);
const InventoryPage = lazy(() =>
  import('./pages/InventoryPage').then((m) => ({ default: m.InventoryPage }))
);
const MaintenancePlansPage = lazy(() =>
  import('./pages/MaintenancePlansPage').then((m) => ({ default: m.MaintenancePlansPage }))
);
const PurchaseOrdersPage = lazy(() =>
  import('./pages/PurchaseOrdersPage').then((m) => ({ default: m.PurchaseOrdersPage }))
);
const RCAPage = lazy(() => import('./pages/RCAPage').then((m) => ({ default: m.RCAPage })));
const RequestPortal = lazy(() =>
  import('./pages/RequestPortal').then((m) => ({ default: m.RequestPortal }))
);
const RequestTrackingPortal = lazy(() => import('./pages/RequestTrackingPortal'));
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const CalendarPage = lazy(() =>
  import('./pages/CalendarPage').then((m) => ({ default: m.CalendarPage }))
);
const UserManual = lazy(() => import('./pages/UserManual').then((m) => ({ default: m.UserManual })));
const DailyChecklistsPage = lazy(() => import('./pages/DailyChecklistsPage'));
const ChecklistFormPage = lazy(() => import('./pages/ChecklistFormPage'));
const RosterPage = lazy(() => import('./pages/RosterPage').then((m) => ({ default: m.RosterPage })));
const NotesPage = lazy(() => import('./pages/NotesPage'));
const CrewsPage = lazy(() => import('./pages/CrewsPage'));
const KitsPage = lazy(() => import('./pages/KitsPage'));
const ContractorsPage = lazy(() => import('./pages/ContractorsPage'));
const MessagesPage = lazy(() => import('./pages/MessagesPage'));

function PageFallback() {
  return (
    <div className="flex min-h-[40vh] items-center justify-center text-sm font-medium text-slate-500">
      Cargando…
    </div>
  );
}

function App() {
  useEffect(() => {
    // Nueva sesión del navegador (cierres de todas las pestañas / apertura en frío):
    // aterrizar siempre en Inicio, salvo portal público o deep links (OT, activo, ítem).
    const isNewSession = !sessionStorage.getItem('session_initialized');
    if (isNewSession) {
      sessionStorage.setItem('session_initialized', 'true');
      const signedIn = hasSession();
      const path = window.location.pathname;
      const search = window.location.search;
      const isPublic = path === '/request' || path === '/request/status' || path === '/manual';
      const isDeepLink = path === '/weekly-report' || path === '/daily-report' ||
        /[?&](wo|folio|asset|item)=/.test(search);
      if (signedIn && !isPublic && !isDeepLink && path !== '/home') {
        window.location.replace('/home');
      }
    }

    // Sync en segundo plano: no bloquea el render ni las listas (GET nunca se encola).
    const handleOnline = () => {
      void syncOfflineQueue();
    };

    if (navigator.onLine) {
      handleOnline();
    }

    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, []);

  return (
    <I18nProvider>
    <BrandingProvider>
    <AuthProvider>
      <ThemeProvider>
        <MaintenanceProvider>
        <BrowserRouter>
          <Suspense fallback={<PageFallback />}>
          <Routes>
          <Route path="/weekly-report" element={<ProtectedRoute><Layout><WeeklyReportPage /></Layout></ProtectedRoute>} />
          <Route path="/daily-report" element={<ProtectedRoute><Layout><DailyReportPage /></Layout></ProtectedRoute>} />
          <Route path="/login" element={<Login />} />
          <Route path="/request" element={<RequestPortal />} />
          <Route path="/request/status" element={<RequestTrackingPortal />} />
          
          <Route
            path="/home"
            element={
              <ProtectedRoute>
                <Layout>
                  <ErrorBoundary>
                    <HomePage />
                  </ErrorBoundary>
                </Layout>
              </ProtectedRoute>
            }
          />

          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <Layout>
                  <Dashboard />
                </Layout>
              </ProtectedRoute>
            } 
          />

          <Route path="/" element={<Navigate to="/home" replace />} />
          
          <Route 
            path="/calendar" 
            element={
              <ProtectedRoute>
                <Layout>
                  <CalendarPage />
                </Layout>
              </ProtectedRoute>
            } 
          />
          
          <Route 
            path="/contractors"
            element={
              <ProtectedRoute>
                <Layout>
                  <ContractorsPage />
                </Layout>
              </ProtectedRoute>
            }
          />

          <Route
            path="/kits"
            element={
              <ProtectedRoute>
                <Layout>
                  <KitsPage />
                </Layout>
              </ProtectedRoute>
            }
          />

          <Route
            path="/crews"
            element={
              <ProtectedRoute>
                <Layout>
                  <CrewsPage />
                </Layout>
              </ProtectedRoute>
            }
          />

          <Route
            path="/roster" 
            element={
              <ProtectedRoute>
                <Layout>
                  <RosterPage />
                </Layout>
              </ProtectedRoute>
            } 
          />
          
          <Route 
            path="/assets" 
            element={
              <ProtectedRoute>
                <Layout>
                  <AssetsPage />
                </Layout>
              </ProtectedRoute>
            } 
          />
          
          <Route 
            path="/stats/*" 
            element={
              <ProtectedRoute>
                <Layout>
                  <StatsPage />
                </Layout>
              </ProtectedRoute>
            } 
          />
          
          <Route 
            path="/files" 
            element={
              <ProtectedRoute>
                <Layout>
                  <FileLibraryPage />
                </Layout>
              </ProtectedRoute>
            } 
          />
          
          <Route 
            path="/meters" 
            element={
              <ProtectedRoute>
                <Layout>
                  <MetersPage />
                </Layout>
              </ProtectedRoute>
            } 
          />
          
          <Route 
            path="/inventory" 
            element={
              <ProtectedRoute>
                <Layout>
                  <InventoryPage />
                </Layout>
              </ProtectedRoute>
            } 
          />

          <Route path="/inventory/review" element={<ProtectedRoute><Layout><InventoryReviewPage /></Layout></ProtectedRoute>} />
          <Route path="/inventory/counts" element={<ProtectedRoute><Layout><InventoryCountsPage /></Layout></ProtectedRoute>} />
          <Route path="/inventory/counts/:id" element={<ProtectedRoute><Layout><InventoryCountDetailPage /></Layout></ProtectedRoute>} />

          <Route 
            path="/maintenance-plans" 
            element={
              <ProtectedRoute>
                <Layout>
                  <MaintenancePlansPage />
                </Layout>
              </ProtectedRoute>
            } 
          />

          <Route 
            path="/purchase-orders" 
            element={
              <ProtectedRoute>
                <Layout>
                  <PurchaseOrdersPage />
                </Layout>
              </ProtectedRoute>
            } 
          />

          <Route 
            path="/users" 
            element={
              <ProtectedRoute>
                <Layout>
                  <UsersPage />
                </Layout>
              </ProtectedRoute>
            } 
          />
          
          <Route
            path="/stats/kpis"
            element={
              <ProtectedRoute>
                <Layout>
                  <KPIPage />
                </Layout>
              </ProtectedRoute>
            }
          />

          {/* Ruta antigua: se conserva para no romper enlaces guardados. */}
          <Route path="/kpis" element={<Navigate to="/stats/kpis" replace />} />

          <Route
            path="/stats/team"
            element={
              <ProtectedRoute>
                <Layout>
                  <TeamPerformancePage />
                </Layout>
              </ProtectedRoute>
            }
          />

          {/* Registro de salidas vive en Inventario; la ruta anterior sigue funcionando. */}
          <Route path="/stats/inventory-compliance" element={<Navigate to="/inventory/compliance" replace />} />
          <Route
            path="/inventory/compliance"
            element={
              <ProtectedRoute>
                <Layout>
                  <InventoryCompliancePage />
                </Layout>
              </ProtectedRoute>
            }
          />

          <Route path="/workload" element={<ProtectedRoute><Layout><WorkloadPage /></Layout></ProtectedRoute>} />

          <Route path="/kpis/technicians/:technicianId" element={<ProtectedRoute><Layout><TechnicianPerformancePage /></Layout></ProtectedRoute>} />

          <Route 
            path="/checklists" 
            element={
              <ProtectedRoute>
                <Layout>
                  <DailyChecklistsPage />
                </Layout>
              </ProtectedRoute>
            } 
          />

          <Route 
            path="/checklists/:id" 
            element={
              <ProtectedRoute>
                <Layout>
                  <ChecklistFormPage />
                </Layout>
              </ProtectedRoute>
            } 
          />

<Route
            path="/notes"
            element={
              <ProtectedRoute>
                <Layout>
                  <NotesPage />
                </Layout>
              </ProtectedRoute>
            }
          />

          <Route
            path="/messages"
            element={
              <ProtectedRoute>
                <Layout>
                  <MessagesPage />
                </Layout>
              </ProtectedRoute>
            }
          />

          <Route
            path="/zones"
            element={<Navigate to="/assets?manageZones=1" replace />}
          />

          <Route 
            path="/permissions" 
            element={
              <ProtectedRoute>
                <Layout>
                  <PermissionsPage />
                </Layout>
              </ProtectedRoute>
            } 
          />

          <Route 
            path="/rca" 
            element={
              <ProtectedRoute>
                <Layout>
                  <RCAPage />
                </Layout>
              </ProtectedRoute>
            } 
          />
          
          <Route path="/manual" element={<UserManual />} />

          <Route 
            path="/settings" 
            element={
              <ProtectedRoute>
                <Layout>
                  <SettingsPage />
                </Layout>
              </ProtectedRoute>
            } 
          />

          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
          </Suspense>
          {/* Avisos y confirmaciones de toda la app (reemplazan alert/confirm del navegador). */}
          <FeedbackHost />
        </BrowserRouter>
        </MaintenanceProvider>
      </ThemeProvider>
    </AuthProvider>
    </BrandingProvider>
    </I18nProvider>
  );
}

export default App;
