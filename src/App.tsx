import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  ClipboardList,
  Coins,
  LayoutDashboard,
  LogOut,
  Menu,
  MonitorSmartphone,
  Package,
  Receipt,
  Settings,
  ShoppingBag,
  Truck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import AuthScreen, { type AuthAdmin } from './components/AuthScreen.tsx';
import AuditLogsView from './components/AuditLogsView.tsx';
import CashView from './components/CashView.tsx';
import DashboardView from './components/DashboardView.tsx';
import DevicesView from './components/DevicesView.tsx';
import ExpensesView from './components/ExpensesView.tsx';
import InventoryView from './components/InventoryView.tsx';
import PosView from './components/PosView.tsx';
import PurchasingView from './components/PurchasingView.tsx';
import ReportsView from './components/ReportsView.tsx';
import SettingsView from './components/SettingsView.tsx';
import WaitersView from './components/WaitersView.tsx';
import { apiFetch, setAuthToken } from './lib/api.ts';
import type { SystemSettings } from './types/pos.ts';

interface AuthStatusResponse {
  needsSetup: boolean;
  authenticated: boolean;
  admin: AuthAdmin | null;
  settings: SystemSettings;
}

const ADMIN_NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'pos', label: 'POS Terminal', icon: ShoppingBag },
  { id: 'waiter_tabs', label: 'Waiter Tabs', icon: UserCheck },
  { id: 'inventory', label: 'Products & Inventory', icon: Package },
  { id: 'purchasing', label: 'Purchasing', icon: Truck },
  { id: 'waiters', label: 'Cashiers & Waiters', icon: Users },
  { id: 'expenses', label: 'Expenses', icon: Receipt },
  { id: 'cash', label: 'Cash Drawer', icon: Coins },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'audit', label: 'Audit Logs', icon: ClipboardList },
  { id: 'devices', label: 'Device Access', icon: MonitorSmartphone },
  { id: 'settings', label: 'Settings', icon: Settings },
] as const;

const CASHIER_NAV_ITEMS = [
  { id: 'pos', label: 'POS Terminal', icon: ShoppingBag },
  { id: 'waiter_tabs', label: 'Waiter Tabs', icon: UserCheck },
  { id: 'sales_history', label: 'Sales History', icon: Receipt },
] as const;

export default function App() {
  const [status, setStatus] = useState<AuthStatusResponse | null>(null);
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [bootError, setBootError] = useState('');

  async function refreshStatus(resetTabOnAuth = false) {
    try {
      const res = await apiFetch<AuthStatusResponse>('/api/auth/status');
      setStatus(res);
      if (resetTabOnAuth && res.authenticated && res.admin) {
        setActiveTab(res.admin.role === 'cashier' ? 'pos' : 'dashboard');
      }
      setBootError('');
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'Unable to reach POS server.');
    }
  }

  useEffect(() => {
    refreshStatus(true);
  }, []);

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore logout network error and clear local state
    }
    setAuthToken(null);
    await refreshStatus(true);
  }

  if (bootError) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="bg-white border border-red-200 rounded-xl p-6 max-w-md w-full space-y-3">
          <h1 className="text-lg font-bold text-slate-900">GALAXY INN POS</h1>
          <p className="text-sm text-red-700">{bootError}</p>
          <button
            type="button"
            onClick={() => refreshStatus(false)}
            className="px-4 py-2 bg-teal-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  if (!status) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="text-sm text-slate-500">Loading GALAXY INN POS...</div>
      </div>
    );
  }

  if (!status.authenticated || !status.admin) {
    return (
      <AuthScreen
        businessName={status.settings.business_name}
        onAuthenticated={() => {
          refreshStatus(true);
        }}
      />
    );
  }

  const isAdmin = status.admin.role === 'admin';
  const navItems = isAdmin ? ADMIN_NAV_ITEMS : CASHIER_NAV_ITEMS;
  const effectiveTab = navItems.some((n) => n.id === activeTab) ? activeTab : navItems[0].id;
  const activeItem = navItems.find((n) => n.id === effectiveTab) ?? navItems[0];

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden no-print"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Sidebar Navigation */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-50 w-64 bg-slate-900 text-slate-100 flex flex-col transition-transform duration-150 lg:translate-x-0 no-print ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="px-5 py-5 border-b border-slate-800 flex items-center justify-between">
          <div>
            <div className="text-base font-bold tracking-tight text-white">
              {status.settings.business_name} POS
            </div>
            <div className="text-xs text-slate-300 mt-0.5 truncate max-w-[180px]">
              {status.admin.full_name}
            </div>
            <div className="text-[11px] font-semibold text-teal-400 uppercase tracking-wider mt-0.5">
              {isAdmin ? 'Administrator' : 'Cashier'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1 text-slate-400 hover:text-white cursor-pointer"
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = effectiveTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="px-4 py-4 border-t border-slate-800 space-y-3 text-xs">
          <div className="text-slate-400">
            <div className="truncate text-slate-300 font-medium">{status.admin.email || status.admin.username}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {isAdmin ? 'Full Management Access' : 'POS & Waiter Tab Operations'}
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 py-2 px-3 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg font-medium transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-4 sm:px-8 py-3.5 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm font-semibold text-slate-700 truncate">
              {status.settings.business_name} / {activeItem.label}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('pos')}
              className="px-3.5 py-1.5 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              New POS Sale
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1400px] w-full mx-auto">
          {effectiveTab === 'dashboard' && isAdmin && (
            <DashboardView settings={status.settings} onNavigate={setActiveTab} />
          )}
          {(effectiveTab === 'pos' || effectiveTab === 'waiter_tabs' || effectiveTab === 'sales_history') && (
            <PosView
              settings={status.settings}
              isAdmin={isAdmin}
              initialSubTab={
                effectiveTab === 'waiter_tabs'
                  ? 'waiter_tabs'
                  : effectiveTab === 'sales_history'
                    ? 'history'
                    : 'terminal'
              }
            />
          )}
          {effectiveTab === 'inventory' && isAdmin && (
            <InventoryView settings={status.settings} />
          )}
          {effectiveTab === 'purchasing' && isAdmin && (
            <PurchasingView settings={status.settings} />
          )}
          {effectiveTab === 'waiters' && isAdmin && (
            <WaitersView settings={status.settings} />
          )}
          {effectiveTab === 'expenses' && isAdmin && (
            <ExpensesView settings={status.settings} />
          )}
          {effectiveTab === 'cash' && isAdmin && (
            <CashView settings={status.settings} />
          )}
          {effectiveTab === 'reports' && isAdmin && (
            <ReportsView settings={status.settings} />
          )}
          {effectiveTab === 'audit' && isAdmin && <AuditLogsView />}
          {effectiveTab === 'devices' && isAdmin && <DevicesView />}
          {effectiveTab === 'settings' && isAdmin && (
            <SettingsView
              settings={status.settings}
              onRefreshConfig={() => refreshStatus(false)}
            />
          )}
        </main>
      </div>
    </div>
  );
}
