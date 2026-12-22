import React, { useEffect, useState } from 'react';
import { UserPlus, Users } from 'lucide-react';
import { apiFetch, formatDateTime, formatMoney } from '../lib/api.ts';
import type { SystemSettings, Waiter } from '../types/pos.ts';
import WaiterTabsPanel from './WaiterTabsPanel.tsx';

interface WaitersViewProps {
  settings: SystemSettings;
}

interface AccountabilityRow {
  waiter_id: number;
  waiter_name: string;
  waiter_code: string;
  active: boolean;
  orders_assigned: number;
  products_issued: number;
  products_returned: number;
  products_sold: number;
  total_billed: number;
  money_collected: number;
  outstanding_balance: number;
}

interface CashierUser {
  id: number;
  username: string;
  full_name: string;
  email: string;
  role: 'cashier';
  active: boolean;
  last_login_at: string | null;
}

export default function WaitersView({ settings }: WaitersViewProps) {
  const [tab, setTab] = useState<'directory' | 'cashiers' | 'waiters' | 'tabs' | 'accountability'>(
    'directory',
  );
  const [waiters, setWaiters] = useState<Waiter[]>([]);
  const [cashiers, setCashiers] = useState<CashierUser[]>([]);
  const [accountability, setAccountability] = useState<AccountabilityRow[]>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Register waiter form (no login access)
  const [wName, setWName] = useState('');
  const [wCode, setWCode] = useState('');
  const [wPhone, setWPhone] = useState('');
  const [creatingWaiter, setCreatingWaiter] = useState(false);

  // Edit waiter modal
  const [editWaiter, setEditWaiter] = useState<Waiter | null>(null);
  const [editWName, setEditWName] = useState('');
  const [editWCode, setEditWCode] = useState('');
  const [editWPhone, setEditWPhone] = useState('');

  // Create cashier form (signs in on /cashier)
  const [cName, setCName] = useState('');
  const [cEmail, setCEmail] = useState('');
  const [cUsername, setCUsername] = useState('');
  const [cPassword, setCPassword] = useState('');
  const [creatingCashier, setCreatingCashier] = useState(false);

  // Reset cashier password modal
  const [resetTarget, setResetTarget] = useState<CashierUser | null>(null);
  const [resetPassword, setResetPassword] = useState('');

  const sym = settings.currency_symbol || 'KES';

  async function loadAll() {
    try {
      const [wRes, cRes, accRes] = await Promise.all([
        apiFetch<{ waiters: Waiter[] }>('/api/waiters'),
        apiFetch<{ cashiers: CashierUser[] }>('/api/cashiers'),
        apiFetch<{ accountability: AccountabilityRow[] }>('/api/waiter-accountability'),
      ]);
      setWaiters(wRes.waiters);
      setCashiers(cRes.cashiers);
      setAccountability(accRes.accountability);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load waiter & cashier data.');
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleRegisterWaiter(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setCreatingWaiter(true);
    try {
      const res = await apiFetch<{ waiter: Waiter }>('/api/waiters', {
        method: 'POST',
        body: JSON.stringify({ name: wName, code: wCode, phone: wPhone }),
      });
      setWName('');
      setWCode('');
      setWPhone('');
      setSuccess(
        `Waiter "${res.waiter.name}" (${res.waiter.code}) added. Cashiers can now select them when issuing drinks.`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add waiter.');
    } finally {
      setCreatingWaiter(false);
    }
  }

  async function handleEditWaiterSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!editWaiter) return;
    setError('');
    setSuccess('');
    try {
      await apiFetch(`/api/waiters/${editWaiter.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editWName.trim(),
          code: editWCode.trim().toUpperCase(),
          phone: editWPhone.trim(),
        }),
      });
      setSuccess(`Updated waiter "${editWName.trim()}".`);
      setEditWaiter(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update waiter.');
    }
  }

  async function toggleWaiterActive(w: Waiter) {
    setError('');
    setSuccess('');
    try {
      await apiFetch(`/api/waiters/${w.id}`, {
        method: 'PUT',
        body: JSON.stringify({ active: !w.active }),
      });
      setSuccess(`${w.name} marked as ${!w.active ? 'active' : 'inactive'}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update waiter.');
    }
  }

  async function handleCreateCashier(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setCreatingCashier(true);
    try {
      const res = await apiFetch<{ cashier: CashierUser }>('/api/cashiers', {
        method: 'POST',
        body: JSON.stringify({
          full_name: cName,
          email: cEmail,
          username: cUsername.trim() || undefined,
          password: cPassword,
        }),
      });
      setCName('');
      setCEmail('');
      setCUsername('');
      setCPassword('');
      setSuccess(
        `Cashier account created. Login username: ${res.cashier.username} · Email: ${res.cashier.email}. They can sign in using either the username or email with the password you set.`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create cashier account.');
    } finally {
      setCreatingCashier(false);
    }
  }

  async function toggleCashierActive(c: CashierUser) {
    setError('');
    setSuccess('');
    try {
      await apiFetch(`/api/cashiers/${c.id}`, {
        method: 'PUT',
        body: JSON.stringify({ active: !c.active }),
      });
      setSuccess(`Cashier ${c.full_name} ${!c.active ? 'enabled' : 'disabled'}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update cashier status.');
    }
  }

  async function handleResetCashierPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetTarget) return;
    setError('');
    try {
      await apiFetch(`/api/cashiers/${resetTarget.id}`, {
        method: 'PUT',
        body: JSON.stringify({ password: resetPassword }),
      });
      setSuccess(`Updated password for cashier ${resetTarget.full_name}.`);
      setResetTarget(null);
      setResetPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update cashier password.');
    }
  }

  const showCashiersSection = tab === 'directory' || tab === 'cashiers';
  const showWaitersSection = tab === 'directory' || tab === 'waiters';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            Cashiers & Waiters
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Create Cashier sign-in accounts, add Waiters (no system access), and review waiter tabs
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto max-w-full">
          {(
            [
              ['directory', 'Create & Manage'],
              ['cashiers', `Cashiers (${cashiers.length})`],
              ['waiters', `Waiters (${waiters.length})`],
              ['tabs', 'Pending Tabs'],
              ['accountability', 'Accountability'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                tab === id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
          {error}
        </div>
      )}
      {success && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-800">
          {success}
        </div>
      )}

      {/* Cashier Accounts Section */}
      {showCashiersSection && (
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-indigo-700" />
            <h3 className="text-base font-bold text-slate-900">
              Cashier Accounts ({cashiers.length})
            </h3>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <form
              onSubmit={handleCreateCashier}
              className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5 space-y-3 self-start"
            >
              <h4 className="text-sm font-semibold text-slate-900">Create New Cashier Account</h4>
              <p className="text-xs text-slate-500">
                Cashiers can sign in using their assigned username or email address and the password you set.
              </p>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={cName}
                  onChange={(e) => setCName(e.target.value)}
                  placeholder="e.g. Jane Wanjiku"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Email *</label>
                <input
                  type="email"
                  required
                  value={cEmail}
                  onChange={(e) => setCEmail(e.target.value)}
                  placeholder="jane@galaxyinn.com"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Username (Optional)
                </label>
                <input
                  type="text"
                  value={cUsername}
                  onChange={(e) => setCUsername(e.target.value)}
                  placeholder="Auto from email if blank"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Password (min 6 chars) *
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={cPassword}
                  onChange={(e) => setCPassword(e.target.value)}
                  placeholder="Set cashier password"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                disabled={creatingCashier}
                className="w-full py-2.5 px-4 bg-indigo-700 hover:bg-indigo-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg cursor-pointer min-h-[40px]"
              >
                {creatingCashier ? 'Creating Cashier...' : 'Create Cashier Account'}
              </button>
            </form>

            <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left py-3 px-4 font-medium">Cashier</th>
                      <th className="text-left py-3 px-4 font-medium">Email / Username</th>
                      <th className="text-left py-3 px-4 font-medium">Last Login</th>
                      <th className="text-left py-3 px-4 font-medium">Status</th>
                      <th className="text-right py-3 px-4 font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {cashiers.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          No cashier accounts created yet.
                        </td>
                      </tr>
                    ) : (
                      cashiers.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-medium text-slate-900">{c.full_name}</td>
                          <td className="py-3 px-4 text-xs text-slate-600">
                            <div>{c.email}</div>
                            <div className="font-mono text-slate-400">@{c.username}</div>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-500">
                            {c.last_login_at ? formatDateTime(c.last_login_at) : 'Never'}
                          </td>
                          <td className="py-3 px-4 text-xs">
                            <span className={c.active ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                              {c.active ? 'Active' : 'Disabled'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                setResetTarget(c);
                                setResetPassword('');
                              }}
                              className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                            >
                              Reset Password
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleCashierActive(c)}
                              className="text-xs font-medium text-amber-700 hover:underline cursor-pointer"
                            >
                              {c.active ? 'Disable' : 'Enable'}
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Waiters Section */}
      {showWaitersSection && (
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-teal-700" />
            <h3 className="text-base font-bold text-slate-900">Waiters ({waiters.length})</h3>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <form
              onSubmit={handleRegisterWaiter}
              className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5 space-y-3 self-start"
            >
              <h4 className="text-sm font-semibold text-slate-900">Add New Waiter</h4>
              <p className="text-xs text-slate-500">
                Waiters have no login or system access. Cashiers select them when issuing drinks.
              </p>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={wName}
                  onChange={(e) => setWName(e.target.value)}
                  placeholder="e.g. Peter Kamau"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Waiter Code (Auto if blank)
                </label>
                <input
                  type="text"
                  value={wCode}
                  onChange={(e) => setWCode(e.target.value)}
                  placeholder="e.g. W-004"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                <input
                  type="text"
                  value={wPhone}
                  onChange={(e) => setWPhone(e.target.value)}
                  placeholder="e.g. 0712345678"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                disabled={creatingWaiter}
                className="w-full py-2.5 px-4 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg cursor-pointer min-h-[40px]"
              >
                {creatingWaiter ? 'Adding Waiter...' : 'Add Waiter'}
              </button>
            </form>

            <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="text-left py-3 px-4 font-medium">Code</th>
                      <th className="text-left py-3 px-4 font-medium">Name</th>
                      <th className="text-left py-3 px-4 font-medium">Phone</th>
                      <th className="text-left py-3 px-4 font-medium">Status</th>
                      <th className="text-right py-3 px-4 font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {waiters.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          No waiters registered yet.
                        </td>
                      </tr>
                    ) : (
                      waiters.map((w) => (
                        <tr key={w.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-mono text-xs">{w.code}</td>
                          <td className="py-3 px-4 font-medium text-slate-900">{w.name}</td>
                          <td className="py-3 px-4 text-xs text-slate-600">{w.phone || '-'}</td>
                          <td className="py-3 px-4 text-xs">
                            <span className={w.active ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                              {w.active ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                setEditWaiter(w);
                                setEditWName(w.name);
                                setEditWCode(w.code);
                                setEditWPhone(w.phone || '');
                              }}
                              className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleWaiterActive(w)}
                              className="text-xs font-medium text-amber-700 hover:underline cursor-pointer"
                            >
                              {w.active ? 'Deactivate' : 'Activate'}
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>
      )}

      {tab === 'tabs' && <WaiterTabsPanel settings={settings} onDataChanged={loadAll} />}

      {tab === 'accountability' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left py-3 px-4 font-medium">Waiter</th>
                  <th className="text-right py-3 px-4 font-medium">Tabs</th>
                  <th className="text-right py-3 px-4 font-medium">Issued</th>
                  <th className="text-right py-3 px-4 font-medium">Returned</th>
                  <th className="text-right py-3 px-4 font-medium">Sold</th>
                  <th className="text-right py-3 px-4 font-medium">Total Billed</th>
                  <th className="text-right py-3 px-4 font-medium">Paid Back</th>
                  <th className="text-right py-3 px-4 font-medium">Pending</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {accountability.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      Register waiters to track accountability.
                    </td>
                  </tr>
                ) : (
                  accountability.map((a) => (
                    <tr key={a.waiter_id} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{a.waiter_name}</div>
                        <div className="text-xs font-mono text-slate-500">{a.waiter_code}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {a.orders_assigned}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {a.products_issued}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {a.products_returned}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-medium">
                        {a.products_sold}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {formatMoney(a.total_billed, sym)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                        {formatMoney(a.money_collected, sym)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums font-semibold ${
                          a.outstanding_balance > 0 ? 'text-red-700' : 'text-slate-500'
                        }`}
                      >
                        {formatMoney(a.outstanding_balance, sym)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Edit Waiter Modal */}
      {editWaiter && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleEditWaiterSubmit}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              Edit Waiter · {editWaiter.name}
            </h3>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={editWName}
                  onChange={(e) => setEditWName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Code *</label>
                <input
                  type="text"
                  required
                  value={editWCode}
                  onChange={(e) => setEditWCode(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                <input
                  type="text"
                  value={editWPhone}
                  onChange={(e) => setEditWPhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditWaiter(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-lg cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reset Cashier Password Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleResetCashierPassword}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              Reset Password · {resetTarget.full_name}
            </h3>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                New Password (min 6 chars)
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-lg cursor-pointer"
              >
                Save Password
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
