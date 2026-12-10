import React, { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import {
  BarChart3,
  Bird,
  ClipboardList,
  Egg,
  FileText,
  History,
  Upload,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Settings,
  ShoppingCart,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { SyncStatusIndicator } from './SyncStatusIndicator';
import type { PermissionKey } from '../types/permissions';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  group: string;
  perm?: PermissionKey;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, group: 'Overview' },
  { to: '/production', label: 'Daily Production', icon: Egg, group: 'Farm Operations', perm: 'can_read_production' },
  { to: '/daily-report', label: 'WhatsApp Report', icon: FileText, group: 'Farm Operations', perm: 'can_read_daily_report' },
  { to: '/batches', label: 'Flocks & Batches', icon: Bird, group: 'Farm Operations', perm: 'can_read_batches' },
  { to: '/sales', label: 'Sales', icon: ShoppingCart, group: 'Sales & Finance', perm: 'can_read_sales' },
  { to: '/purchases', label: 'Purchases', icon: Package, group: 'Sales & Finance', perm: 'can_read_purchases' },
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

export function Layout() {
  const { profile, logout, hasPerm, isAdmin } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const roleLabel = profile?.role === 'owner' ? 'Owner' : profile?.role === 'admin' ? 'Admin' : 'Staff';

  const visibleNav = NAV_ITEMS.filter((item) => (!item.adminOnly || isAdmin) && (!item.perm || hasPerm(item.perm)));
  const mobilePrimaryNav = visibleNav.filter((item) => ['/', '/production', '/batches', '/sales', '/purchases'].includes(item.to));

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-slate-50">
      {/* Mobile Header */}
      <header className="no-print sticky top-0 z-50 md:hidden flex items-center justify-between bg-emerald-800 text-white px-4 py-3 shadow">
        <div className="flex items-center gap-2 font-semibold">
          <Egg className="w-5 h-5 text-amber-300" />
          <span>Farm Book Ng</span>
        </div>
        <div className="flex items-center gap-3">
          <SyncStatusIndicator compact dark />
          <button
            onClick={() => setMobileOpen(!mobileOpen)}
            className="p-1.5 rounded hover:bg-emerald-700"
            aria-label="Toggle Menu"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {/* Sidebar */}
      <aside
        className={`no-print ${
          mobileOpen ? 'fixed inset-0 z-40 flex' : 'hidden'
        } md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 bg-emerald-900 text-slate-100`}
      >
        <div className="flex flex-col flex-1 min-h-0 w-64 bg-emerald-900">
          <div className="flex items-center justify-between px-4 py-5 border-b border-emerald-800">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-lg bg-emerald-800 text-amber-300">
                <Egg className="w-6 h-6" />
              </div>
              <div>
                <h1 className="font-bold text-base leading-tight">Farm Book Ng</h1>
                <p className="text-xs text-emerald-300">Poultry Management</p>
              </div>
            </div>
            <button
              onClick={() => setMobileOpen(false)}
              className="md:hidden p-1 text-emerald-200 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
            {visibleNav.map((item, index) => {
              const Icon = item.icon;
              return (
                <React.Fragment key={item.to}>
                  {(index === 0 || visibleNav[index - 1].group !== item.group) && (
                    <p className={`px-3 ${index === 0 ? '' : 'pt-4'} pb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-400`}>{item.group}</p>
                  )}
                  <NavLink
                    to={item.to}
                    end={item.to === '/'}
                    onClick={() => setMobileOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition ${
                        isActive
                          ? 'bg-emerald-700 text-white shadow-sm'
                          : 'text-emerald-100 hover:bg-emerald-800/70'
                      }`
                    }
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </NavLink>
                </React.Fragment>
              );
            })}
          </nav>

          <div className="p-4 border-t border-emerald-800 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-emerald-300">Sync Status</span>
              <SyncStatusIndicator dark />
            </div>
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-sm font-medium truncate">{profile?.displayName}</p>
                <p className="text-xs text-emerald-300 uppercase tracking-wider">{roleLabel}</p>
              </div>
              <button
                onClick={logout}
                title="Sign Out"
                className="p-2 rounded-lg text-emerald-200 hover:bg-emerald-800 hover:text-white"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
        {mobileOpen && (
          <div className="flex-1 bg-black/50 md:hidden" onClick={() => setMobileOpen(false)} />
        )}
      </aside>

      {/* Main Content */}
      <main className="flex-1 md:pl-64 min-w-0 pb-20 md:pb-0">
        <div className="max-w-7xl mx-auto p-4 sm:p-6 lg:p-8">
          <Outlet />
        </div>
      </main>

      <nav aria-label="Quick navigation" className="no-print fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-slate-200 bg-white/95 px-2 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgba(15,23,42,0.08)] backdrop-blur md:hidden">
        {mobilePrimaryNav.map((item) => {
          const Icon = item.icon;
          const shortLabel = item.to === '/' ? 'Home' : item.to === '/production' ? 'Production' : item.to === '/batches' ? 'Flocks' : 'Sales';
          return (
            <NavLink key={item.to} to={item.to} end={item.to === '/'} className={({ isActive }) => `flex min-h-14 flex-col items-center justify-center gap-1 text-[10px] font-semibold ${isActive ? 'text-emerald-800' : 'text-slate-500'}`}>
              {({ isActive }) => <><span className={`rounded-xl px-3 py-1 ${isActive ? 'bg-emerald-100' : ''}`}><Icon className="h-4 w-4" /></span><span>{shortLabel}</span></>}
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
}
