import React, { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api.ts';
import type { BusinessDivision, SystemSettings } from '../types/pos.ts';

interface SettingsViewProps {
  settings: SystemSettings;
  onRefreshConfig: () => Promise<void>;
}

export default function SettingsView({
  settings,
  onRefreshConfig,
}: SettingsViewProps) {
  const [businessName, setBusinessName] = useState(settings.business_name);
  const [businessAddress, setBusinessAddress] = useState(settings.business_address);
  const [businessPhone, setBusinessPhone] = useState(settings.business_phone);
  const [currencyCode, setCurrencyCode] = useState(settings.currency_code);
  const [currencySymbol, setCurrencySymbol] = useState(settings.currency_symbol);
  const [taxEnabled, setTaxEnabled] = useState(settings.tax_enabled);
  const [taxRate, setTaxRate] = useState(String(settings.default_tax_rate));
  const [receiptFooter, setReceiptFooter] = useState(settings.receipt_footer);
  const [divisions, setDivisions] = useState<BusinessDivision[]>([]);
  const [divDrafts, setDivDrafts] = useState<Record<number, { name: string; description: string }>>({});

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function loadDivisions() {
    try {
      const res = await apiFetch<{ divisions: BusinessDivision[] }>('/api/divisions');
      setDivisions(res.divisions);
      const map: Record<number, { name: string; description: string }> = {};
      for (const d of res.divisions) {
        map[d.id] = { name: d.name, description: d.description };
      }
      setDivDrafts(map);
    } catch {
      // non-fatal
    }
  }

  useEffect(() => {
    loadDivisions();
  }, []);

  async function handleSaveDivision(id: number) {
    const draft = divDrafts[id];
    if (!draft || !draft.name.trim()) {
      setError('Business owner label cannot be empty.');
      return;
    }
    setError('');
    setSuccess('');
    try {
      await apiFetch(`/api/divisions/${id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: draft.name.trim(),
          description: draft.description.trim(),
        }),
      });
      await loadDivisions();
      await onRefreshConfig();
      setSuccess(`Updated label to "${draft.name.trim()}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update business label.');
    }
  }

  async function saveBusinessSettings(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          business_name: businessName,
          business_address: businessAddress,
          business_phone: businessPhone,
          currency_code: currencyCode,
          currency_symbol: currencySymbol,
          tax_enabled: taxEnabled,
          default_tax_rate: Number(taxRate) || 0,
          receipt_footer: receiptFooter,
        }),
      });
      await onRefreshConfig();
      setSuccess('Business and tax settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.');
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setSuccess('Administrator password updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update password.');
    }
  }

  async function handleSeedSample() {
    setError('');
    setSuccess('');
    try {
      const res = await apiFetch<{ seeded: boolean; message: string }>('/api/admin/seed-sample', {
        method: 'POST',
      });
      await onRefreshConfig();
      setSuccess(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sample test data.');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-900">System Settings</h2>
        <p className="text-sm text-slate-500 mt-0.5">
          Configure business identity, tax calculation, receipt footer, and administrator security
        </p>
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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <form
          onSubmit={saveBusinessSettings}
          className="bg-white border border-slate-200 rounded-lg p-6 space-y-4"
        >
          <h3 className="text-base font-bold text-slate-900">Business & Tax Configuration</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Business Name
              </label>
              <input
                type="text"
                required
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
              <input
                type="text"
                value={businessPhone}
                onChange={(e) => setBusinessPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
            <input
              type="text"
              value={businessAddress}
              onChange={(e) => setBusinessAddress(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Currency Code
              </label>
              <input
                type="text"
                value={currencyCode}
                onChange={(e) => setCurrencyCode(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Symbol</label>
              <input
                type="text"
                value={currencySymbol}
                onChange={(e) => setCurrencySymbol(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Tax Rate (%)</label>
              <input
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={taxRate}
                onChange={(e) => setTaxRate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={taxEnabled}
              onChange={(e) => setTaxEnabled(e.target.checked)}
              className="rounded border-slate-300"
            />
            Enable default tax calculation on POS checkout
          </label>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Receipt Footer</label>
            <input
              type="text"
              value={receiptFooter}
              onChange={(e) => setReceiptFooter(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 bg-teal-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
          >
            Save Business Settings
          </button>
        </form>

        <div className="space-y-6">
          <form
            onSubmit={handleChangePassword}
            className="bg-white border border-slate-200 rounded-lg p-6 space-y-3"
          >
            <h3 className="text-base font-bold text-slate-900">Change Administrator Password</h3>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Current Password
              </label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                New Password (min 6 chars)
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 bg-slate-900 text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              Update Password
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-3">
            <h3 className="text-base font-bold text-slate-900">Business Owner Labels (Admin 1 & Admin 2)</h3>
            <p className="text-xs text-slate-500">
              Rename the two product owners tracked on your dashboard and profit reports.
            </p>
            <div className="space-y-3">
              {divisions.map((d) => {
                const draft = divDrafts[d.id] ?? { name: d.name, description: d.description };
                return (
                  <div key={d.id} className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700">
                        Business {d.code === 'A' ? '1' : '2'} Label
                      </span>
                      <button
                        type="button"
                        onClick={() => handleSaveDivision(d.id)}
                        className="px-3 py-1 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-md cursor-pointer"
                      >
                        Save
                      </button>
                    </div>
                    <input
                      type="text"
                      value={draft.name}
                      onChange={(e) =>
                        setDivDrafts((prev) => ({
                          ...prev,
                          [d.id]: { ...draft, name: e.target.value },
                        }))
                      }
                      className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-3">
            <h3 className="text-base font-bold text-slate-900">Sample Test Data</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Populates sample drinks with product images across Beer, Wine, Gin, and Whiskey,
              registered waiters, cashier accounts, pending waiter drink tabs, suppliers, purchases,
              sales, expenses, and cash drawer activity when the database is empty. Existing
              records are never overwritten.
            </p>
            <button
              type="button"
              onClick={handleSeedSample}
              className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              Load Sample Test Data
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
