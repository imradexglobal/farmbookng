import React, { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Egg } from 'lucide-react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { FarmDataProvider } from './contexts/FarmDataContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { DialogProvider } from './contexts/DialogContext';
import { Layout } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { EmailVerificationPage } from './pages/EmailVerificationPage';
import { EmailChangeRequestPage } from './pages/EmailChangeRequestPage';
import { FarmOnboardingPage } from './pages/FarmOnboardingPage';
import { FarmChooserPage } from './pages/FarmChooserPage';
import type { PermissionKey } from './types/permissions';

const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const ProductionLogPage = lazy(() => import('./pages/ProductionLogPage').then((m) => ({ default: m.ProductionLogPage })));
const ProductionHistoryPage = lazy(() => import('./pages/ProductionHistoryPage').then((m) => ({ default: m.ProductionHistoryPage })));
const DailyReportPage = lazy(() => import('./pages/DailyReportPage').then((m) => ({ default: m.DailyReportPage })));
const BatchesPage = lazy(() => import('./pages/BatchesPage').then((m) => ({ default: m.BatchesPage })));
const OrdersPosPage = lazy(() => import('./pages/OrdersPosPage').then((m) => ({ default: m.OrdersPosPage })));
const OrdersHistoryPage = lazy(() => import('./pages/OrdersHistoryPage').then((m) => ({ default: m.OrdersHistoryPage })));

function LegacyOrdersRedirect({ history = false }: { history?: boolean }) {
  const { hasPerm } = useAuth();
  const location = useLocation();
  const base = hasPerm('can_read_sales') ? '/sales' : '/purchases';
  return <Navigate to={`${base}${history ? '/history' : ''}${history ? '' : location.search}`} replace />;
}
const CustomersPaymentsPage = lazy(() => import('./pages/CustomersPaymentsPage').then((m) => ({ default: m.CustomersPaymentsPage })));
const InventoryPage = lazy(() => import('./pages/InventoryPage').then((m) => ({ default: m.InventoryPage })));
const FinancePage = lazy(() => import('./pages/FinancePage').then((m) => ({ default: m.FinancePage })));
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })));
const OperationalReportsPage = lazy(() => import('./pages/OperationalReportsPage').then((m) => ({ default: m.OperationalReportsPage })));
const SalesPurchaseReportsPage = lazy(() => import('./pages/SalesPurchaseReportsPage').then((m) => ({ default: m.SalesPurchaseReportsPage })));
const StaffPage = lazy(() => import('./pages/StaffPage').then((m) => ({ default: m.StaffPage })));
const FarmSetupPage = lazy(() => import('./pages/FarmSetupPage').then((m) => ({ default: m.FarmSetupPage })));
const AuditLogsPage = lazy(() => import('./pages/AuditLogsPage').then((m) => ({ default: m.AuditLogsPage })));
const HistoricalBatchImportPage = lazy(() => import('./pages/HistoricalBatchImportPage').then((m) => ({ default: m.HistoricalBatchImportPage })));

function LoadingScreen({ label }: { label: string }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-8 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 ring-1 ring-emerald-500/25 dark:text-emerald-400">
        <Egg className="h-5 w-5 animate-pulse" />
      </div>
      <p className="text-sm font-medium text-slate-600 dark:text-slate-400">{label}</p>
    </div>
  );
}

function ProtectedRoute({ children, perm }: { children: React.ReactNode; perm?: PermissionKey }) {
  const {
    user,
    profile,
    activeTenantId,
    needsFarmOnboarding,
    needsFarmSelection,
    loading,
    hasPerm,
  } = useAuth();
  if (loading) return <LoadingScreen label="Verifying session…" />;
  if (!user) return <Navigate to="/login" replace />;
  if (needsFarmOnboarding) return <Navigate to="/onboarding" replace />;
  if (needsFarmSelection || !activeTenantId || !profile) return <Navigate to="/farms" replace />;
  if (perm && !hasPerm(perm)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function AppRoutes() {
  const { user, profile, activeTenantId, loading, signingIn } = useAuth();
  const [dismissedEmailRequestUid, setDismissedEmailRequestUid] = useState<string | null>(null);

  useEffect(() => {
    // Keep numeric field behavior consistent across pages and dialogs.
    const selectEmptyOrZero = (event: FocusEvent) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || input.type !== 'number') return;
      if (input.value === '' || Number(input.value) === 0) input.select();
    };
    const preventArrowChanges = (event: KeyboardEvent) => {
      const input = event.target;
      if (input instanceof HTMLInputElement && input.type === 'number' && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault();
      }
    };
    document.addEventListener('focusin', selectEmptyOrZero);
    document.addEventListener('keydown', preventArrowChanges);
    return () => {
      document.removeEventListener('focusin', selectEmptyOrZero);
      document.removeEventListener('keydown', preventArrowChanges);
    };
  }, []);

  if (loading) return <LoadingScreen label="Initializing Farm Book Ng…" />;
  if (!signingIn && user && !user.emailVerified) return <EmailVerificationPage />;
  if (!signingIn && user && profile?.emailChangeRequest && dismissedEmailRequestUid !== user.uid) {
    return <EmailChangeRequestPage onDismiss={() => setDismissedEmailRequestUid(user.uid)} />;
  }

  return (
    <Suspense fallback={<LoadingScreen label="Loading module…" />}>
      <Routes>
        <Route path="/login" element={signingIn ? <LoginPage /> : user ? <Navigate to="/" replace /> : <LoginPage />} />
        <Route
          path="/onboarding"
          element={!user ? <Navigate to="/login" replace /> : <FarmOnboardingPage />}
        />
        <Route
          path="/farms"
          element={!user ? <Navigate to="/login" replace /> : <FarmChooserPage allowBack={Boolean(activeTenantId)} />}
        />
        <Route
          path="/farms/new"
          element={!user ? <Navigate to="/login" replace /> : <FarmOnboardingPage allowBack={Boolean(activeTenantId)} />}
        />
        <Route
          path="/"
          element={
            <ProtectedRoute>
              <Layout key={activeTenantId || 'no-tenant'} />
            </ProtectedRoute>
          }
        >
          <Route index element={<DashboardPage />} />
          <Route path="production" element={<ProtectedRoute perm="can_read_production"><ProductionLogPage /></ProtectedRoute>} />
          <Route path="production/history" element={<ProtectedRoute perm="can_read_production"><ProductionHistoryPage /></ProtectedRoute>} />
          <Route path="daily-report" element={<ProtectedRoute perm="can_read_daily_report"><DailyReportPage /></ProtectedRoute>} />
          <Route path="batches" element={<ProtectedRoute perm="can_read_batches"><BatchesPage /></ProtectedRoute>} />
          <Route path="sales" element={<ProtectedRoute perm="can_read_sales"><OrdersPosPage key="sales" mode="sales" /></ProtectedRoute>} />
          <Route path="sales/history" element={<ProtectedRoute perm="can_read_sales"><OrdersHistoryPage mode="sales" /></ProtectedRoute>} />
          <Route path="purchases" element={<ProtectedRoute perm="can_read_purchases"><OrdersPosPage key="purchases" mode="purchases" /></ProtectedRoute>} />
          <Route path="purchases/history" element={<ProtectedRoute perm="can_read_purchases"><OrdersHistoryPage mode="purchases" /></ProtectedRoute>} />
          <Route path="orders" element={<LegacyOrdersRedirect />} />
          <Route path="orders/history" element={<LegacyOrdersRedirect history />} />
          <Route path="customers" element={<ProtectedRoute perm="can_read_customers"><CustomersPaymentsPage /></ProtectedRoute>} />
          <Route path="customers/:customerId/statement" element={<ProtectedRoute perm="can_read_customers"><CustomersPaymentsPage /></ProtectedRoute>} />
          <Route path="inventory" element={<ProtectedRoute perm="can_read_inventory"><InventoryPage /></ProtectedRoute>} />
          <Route path="finance" element={<ProtectedRoute perm="can_read_finance"><FinancePage /></ProtectedRoute>} />
          <Route path="analytics" element={<ProtectedRoute perm="can_view_reports"><AnalyticsPage /></ProtectedRoute>} />
          <Route path="reports/operations" element={<ProtectedRoute perm="can_view_reports"><OperationalReportsPage /></ProtectedRoute>} />
          <Route path="reports/sales-purchases" element={<ProtectedRoute perm="can_view_reports"><SalesPurchaseReportsPage /></ProtectedRoute>} />
          <Route path="staff" element={<ProtectedRoute perm="can_read_staff"><StaffPage /></ProtectedRoute>} />
          <Route path="farm-setup" element={<ProtectedRoute perm="can_read_farm_setup"><FarmSetupPage /></ProtectedRoute>} />
          <Route path="audit" element={<ProtectedRoute perm="can_view_audit"><AuditLogsPage /></ProtectedRoute>} />
          <Route path="data-import" element={<ProtectedRoute perm="can_manage_database_imports"><HistoricalBatchImportPage /></ProtectedRoute>} />
        </Route>
      </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <DialogProvider>
        <AuthProvider>
          <FarmDataProvider>
            <BrowserRouter>
              <AppRoutes />
            </BrowserRouter>
          </FarmDataProvider>
        </AuthProvider>
      </DialogProvider>
    </ThemeProvider>
  );
}
