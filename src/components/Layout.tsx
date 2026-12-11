import React, { useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeftRight,
  BarChart3,
  Bird,
  ChevronRight,
  ClipboardList,
  Egg,
  FileText,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Settings,
  ShoppingCart,
  Upload,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useFarmData } from '../contexts/FarmDataContext';
import { SyncStatusIndicator } from './SyncStatusIndicator';
import { ThemeToggle } from './ThemeToggle';
import type { PermissionKey } from '../types/permissions';

interface NavItem {
  to: string;
  label: string;
  shortLabel?: string;
  icon: React.ComponentType<{ className?: string }>;
  group: string;
  perm?: PermissionKey;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard', shortLabel: 'Home', icon: LayoutDashboard, group: 'Overview' },
  { to: '/production', label: 'Daily Production', shortLabel: 'Production', icon: Egg, group: 'Farm Operations', perm: 'can_read_production' },
  { to: '/daily-report', label: 'WhatsApp Report', icon: FileText, group: 'Farm Operations', perm: 'can_read_daily_report' },
  { to: '/batches', label: 'Flocks & Batches', shortLabel: 'Flocks', icon: Bird, group: 'Farm Operations', perm: 'can_read_batches' },
  { to: '/sales', label: 'Sales', shortLabel: 'Sales', icon: ShoppingCart, group: 'Sales & Finance', perm: 'can_read_sales' },
  { to: '/purchases', label: 'Purchases', shortLabel: 'Purchases', icon: Package, group: 'Sales & Finance', perm: 'can_read_purchases' },
  { to: '/customers', label: 'Customers & Payments', icon: ClipboardList, group: 'Sales & Finance', perm: 'can_read_customers' },
  { to: '/inventory', label: 'Inventory & Stock', icon: Package, group: 'Sales & Finance', perm: 'can_read_inventory' },
  { to: '/finance', label: 'Finance & Expenses', icon: Wallet, group: 'Sales & Finance', perm: 'can_read_finance' },
  { to: '/analytics', label: 'Analytics & Charts', icon: BarChart3, group: 'Reports', perm: 'can_view_reports' },
  { to: '/reports/sales-purchases', label: 'Sales & Purchase Reports', icon: BarChart3, group: 'Reports', perm: 'can_view_reports' },
  { to: '/reports/operations', label: 'Feed & Egg Stock Reports', icon: FileText, group: 'Reports', perm: 'can_view_reports' },
  { to: '/staff', label: 'Staff & Permissions', icon: Users, group: 'Administration', perm: 'can_read_staff' },
  { to: '/farm-setup', label: 'Farm Setup', icon: Settings, group: 'Administration', perm: 'can_read_farm_setup' },
  { to: '/audit', label: 'Audit Trail', icon: History, group: 'Administration', perm: 'can_view_audit' },
  { to: '/data-import', label: 'Historical Data Import', icon: Upload, group: 'Administration', perm: 'can_manage_database_imports' },
];

const ROUTE_TITLES: Array<{ match: (path: string) => boolean; group: string; title: string }> = [
  { match: (p) => p === '/', group: 'Overview', title: 'Executive Dashboard' },
  { match: (p) => p === '/production/history', group: 'Farm Operations', title: 'Production History' },
  { match: (p) => p.startsWith('/production'), group: 'Farm Operations', title: 'Daily Production' },
  { match: (p) => p.startsWith('/daily-report'), group: 'Farm Operations', title: 'WhatsApp & Daily Reports' },
  { match: (p) => p.startsWith('/batches'), group: 'Farm Operations', title: 'Flocks & Batches' },
  { match: (p) => p === '/sales/history', group: 'Sales & Finance', title: 'Sales History' },
  { match: (p) => p.startsWith('/sales'), group: 'Sales & Finance', title: 'Sales & Invoicing' },
  { match: (p) => p === '/purchases/history', group: 'Sales & Finance', title: 'Purchase History' },
  { match: (p) => p.startsWith('/purchases'), group: 'Sales & Finance', title: 'Purchases & Feed Lots' },
  { match: (p) => p.includes('/statement'), group: 'Sales & Finance', title: 'Account Statement' },
  { match: (p) => p.startsWith('/customers'), group: 'Sales & Finance', title: 'Customers, Vendors & Payments' },
  { match: (p) => p.startsWith('/inventory'), group: 'Sales & Finance', title: 'Inventory & Stock Control' },
  { match: (p) => p.startsWith('/finance'), group: 'Sales & Finance', title: 'Finance & Expenses' },
  { match: (p) => p.startsWith('/analytics'), group: 'Reports', title: 'Analytics & Performance' },
  { match: (p) => p.startsWith('/reports/sales-purchases'), group: 'Reports', title: 'Sales & Purchase Reports' },
  { match: (p) => p.startsWith('/reports/operations'), group: 'Reports', title: 'Feed & Egg Stock Reports' },
  { match: (p) => p.startsWith('/staff'), group: 'Administration', title: 'Staff, HR & Access Control' },
  { match: (p) => p.startsWith('/farm-setup'), group: 'Administration', title: 'Farm Setup & Configuration' },
  { match: (p) => p.startsWith('/audit'), group: 'Administration', title: 'System Audit Trail' },
  { match: (p) => p.startsWith('/data-import'), group: 'Administration', title: 'Farm Data Import & Export' },
];

const MOBILE_GRID_COLS: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-3',
  4: 'grid-cols-4',
  5: 'grid-cols-5',
};

export function Layout() {
  const { profile, activeFarm, memberships, pendingInvites, logout, hasPerm, isAdmin } = useAuth();
  const { farmConfig } = useFarmData();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const roleLabel =
    profile?.role === 'owner'
      ? 'Owner'
      : profile?.role === 'admin'
        ? 'Admin'
        : profile?.role === 'manager'
          ? 'Manager'
          : profile?.role === 'accountant'
            ? 'Accountant'
            : 'Staff';

  const farmDisplayName = farmConfig?.info?.farmName?.trim() || activeFarm?.farmName || 'Farm Book Ng';
  const activeMembershipCount = memberships.filter((m) => m.active !== false && m.inviteStatus !== 'revoked').length;
  const farmCodeLabel = farmConfig?.info?.farmCode?.trim() || activeFarm?.farmCode || '';
  const visibleNav = useMemo(
    () => NAV_ITEMS.filter((item) => (!item.adminOnly || isAdmin) && (!item.perm || hasPerm(item.perm))),
    [isAdmin, hasPerm]
  );

  const mobilePrimaryNav = useMemo(
    () => visibleNav.filter((item) => ['/', '/production', '/batches', '/sales', '/purchases'].includes(item.to)),
    [visibleNav]
  );

  const currentRouteMeta = useMemo(
    () => ROUTE_TITLES.find((r) => r.match(location.pathname)) ?? { group: 'Workspace', title: 'Farm Book Ng' },
    [location.pathname]
  );

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  const userInitials = useMemo(() => {
    const name = profile?.displayName || profile?.email || 'U';
    return name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('');
  }, [profile]);

  const mobileColsClass = MOBILE_GRID_COLS[mobilePrimaryNav.length] ?? 'grid-cols-4';

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-[var(--erp-bg)] text-[var(--erp-text)]">
      {/* Mobile Header */}
      <header className="no-print sticky top-0 z-50 flex h-13 items-center justify-between border-b border-[var(--erp-sidebar-border)] bg-[var(--erp-sidebar-bg)] px-3.5 text-white shadow-sm md:hidden">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 text-amber-300 ring-1 ring-emerald-400/25">
            <Egg className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold leading-tight">{farmDisplayName}</p>
            <p className="truncate text-[11px] text-emerald-300/90">{currentRouteMeta.title}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <SyncStatusIndicator compact dark />
          <ThemeToggle variant="icon" inverse />
          <button
            type="button"
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-expanded={mobileOpen}
            aria-label="Toggle Menu"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-white/10 text-white hover:bg-white/20"
          >
            {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {/* Sidebar (Desktop fixed + Mobile Drawer) */}
      <aside
        className={`no-print ${
          mobileOpen ? 'fixed inset-0 z-40 flex' : 'hidden'
        } md:fixed md:inset-y-0 md:flex md:w-64 md:flex-col`}
      >
        <div className="flex min-h-0 w-68 max-w-[85vw] flex-col border-r border-[var(--erp-sidebar-border)] bg-[var(--erp-sidebar-bg)] text-slate-100 md:w-64 md:max-w-none flex-1">
          {/* Brand & Active Farm Context */}
          <div className="border-b border-[var(--erp-sidebar-border)] px-4 py-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 text-amber-300 ring-1 ring-emerald-400/30">
                  <Egg className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold tracking-tight text-white">{farmDisplayName}</p>
                  <p className="truncate text-[11px] text-emerald-300/85">
                    {farmCodeLabel ? `${farmCodeLabel} · ` : ''}Farm Book ERP
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation menu"
                className="rounded-lg p-1.5 text-emerald-200 hover:bg-white/10 hover:text-white md:hidden"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                navigate('/farms');
              }}
              className="flex w-full items-center justify-between rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-100 transition hover:bg-white/10"
            >
              <span className="inline-flex items-center gap-1.5 truncate">
                <ArrowLeftRight className="h-3.5 w-3.5 text-emerald-300" />
                {activeMembershipCount > 1 ? `Switch Farm (${activeMembershipCount})` : 'Farms & Registration'}
              </span>
              {pendingInvites.length > 0 && (
                <span className="rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-slate-950">
                  {pendingInvites.length} invite
                </span>
              )}
            </button>
          </div>

          {/* Navigation Links */}
          <nav aria-label="Primary navigation" className="flex-1 space-y-0.5 overflow-y-auto px-3 py-3">
            {visibleNav.map((item, index) => {
              const Icon = item.icon;
              return (
                <React.Fragment key={item.to}>
                  {(index === 0 || visibleNav[index - 1].group !== item.group) && (
                    <p
                      className={`px-2.5 ${
                        index === 0 ? 'pt-1' : 'pt-4'
                      } pb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-400/85`}
                    >
                      {item.group}
                    </p>
                  )}
                  <NavLink
                    to={item.to}
                    end={item.to === '/'}
                    onClick={() => setMobileOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition ${
                        isActive
                          ? 'bg-emerald-500/20 text-white ring-1 ring-emerald-400/30 shadow-xs'
                          : 'text-slate-300 hover:bg-white/8 hover:text-white'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <Icon
                          className={`h-4 w-4 shrink-0 ${
                            isActive ? 'text-emerald-300' : 'text-slate-400'
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </>
                    )}
                  </NavLink>
                </React.Fragment>
              );
            })}
          </nav>

          {/* Sidebar Footer */}
          <div className="space-y-3 border-t border-[var(--erp-sidebar-border)] p-3.5">
            <ThemeToggle variant="segmented" inverse />
            <div className="flex items-center justify-between gap-2 rounded-xl bg-black/20 px-2.5 py-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 text-xs font-bold text-emerald-200">
                  {userInitials || 'FB'}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-white">
                    {profile?.displayName || profile?.email}
                  </p>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300/90">
                    {roleLabel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={logout}
                title="Sign Out"
                aria-label="Sign Out"
                className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
        {mobileOpen && (
          <div
            className="flex-1 bg-slate-950/60 backdrop-blur-xs md:hidden"
            onClick={() => setMobileOpen(false)}
          />
        )}
      </aside>

      {/* Main Workspace Column */}
      <div className="flex min-w-0 flex-1 flex-col md:pl-64">
        {/* Desktop Top Utility Bar */}
        <header className="no-print sticky top-0 z-30 hidden h-14 items-center justify-between gap-4 border-b border-[var(--erp-border)] bg-white/90 px-6 backdrop-blur-md dark:bg-[#0D141D]/90 md:flex">
          <div className="flex items-center gap-2 text-xs min-w-0">
            <span className="font-semibold text-slate-400 dark:text-slate-500">
              {currentRouteMeta.group}
            </span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
            <span className="truncate font-semibold text-slate-800 dark:text-slate-100">
              {currentRouteMeta.title}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/farms')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200 dark:hover:bg-slate-800"
              title="Switch farm or register a new farm"
            >
              <ArrowLeftRight className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span className="max-w-[140px] truncate">{farmDisplayName}</span>
              {pendingInvites.length > 0 && (
                <span className="rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-slate-950">
                  {pendingInvites.length}
                </span>
              )}
            </button>
            <SyncStatusIndicator />
            <ThemeToggle variant="pill" />
            <div className="h-5 w-px bg-[var(--erp-border)]" aria-hidden="true" />
            <div className="flex items-center gap-2">
              <div className="text-right">
                <p className="text-xs font-semibold leading-tight text-slate-800 dark:text-slate-100">
                  {profile?.displayName || 'User'}
                </p>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                  {roleLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={logout}
                title="Sign Out"
                aria-label="Sign Out"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </header>

        {/* Page Viewport */}
        <main className="flex-1 min-w-0 pb-20 md:pb-8">
          <div className="mx-auto max-w-7xl p-4 sm:p-6 lg:p-8">
            <Outlet />
          </div>
        </main>
      </div>

      {/* Mobile Fixed Quick Navigation */}
      {mobilePrimaryNav.length > 0 && (
        <nav
          aria-label="Quick navigation"
          className={`no-print fixed inset-x-0 bottom-0 z-30 grid ${mobileColsClass} border-t border-[var(--erp-border)] bg-white/95 px-1.5 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgba(15,23,42,0.08)] backdrop-blur-md dark:bg-[#0E1620]/95 dark:shadow-[0_-4px_20px_rgba(0,0,0,0.45)] md:hidden`}
        >
          {mobilePrimaryNav.map((item) => {
            const Icon = item.icon;
            const shortLabel = item.shortLabel || item.label;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `flex min-h-13 flex-col items-center justify-center gap-0.5 text-[10px] font-semibold transition ${
                    isActive
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span
                      className={`rounded-lg px-2.5 py-1 transition ${
                        isActive ? 'bg-emerald-100 dark:bg-emerald-500/20' : ''
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="truncate max-w-full px-0.5">{shortLabel}</span>
                  </>
                )}
              </NavLink>
            );
          })}
        </nav>
      )}
    </div>
  );
}
