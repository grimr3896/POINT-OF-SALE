import React, { useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw, TrendingUp, UserPlus } from 'lucide-react';
import { apiFetch, formatDateTime, formatMoney } from '../lib/api.ts';
import type { DashboardSummary, DivisionScope, SystemSettings } from '../types/pos.ts';

interface DashboardViewProps {
  settings: SystemSettings;
  onNavigate: (tab: string) => void;
}

export default function DashboardView({
  settings,
  onNavigate,
}: DashboardViewProps) {
  const [scope, setScope] = useState<DivisionScope>('CONSOLIDATED');
  const [summaryAll, setSummaryAll] = useState<DashboardSummary | null>(null);
  const [summaryA, setSummaryA] = useState<DashboardSummary | null>(null);
  const [summaryB, setSummaryB] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const sym = settings.currency_symbol || 'KES';

  async function loadDashboard() {
    setLoading(true);
    setError('');
    try {
      const [resAll, resA, resB] = await Promise.all([
        apiFetch<{ summary: DashboardSummary }>('/api/dashboard?scope=CONSOLIDATED'),
        apiFetch<{ summary: DashboardSummary }>('/api/dashboard?scope=A'),
        apiFetch<{ summary: DashboardSummary }>('/api/dashboard?scope=B'),
      ]);
      setSummaryAll(resAll.summary);
      setSummaryA(resA.summary);
      setSummaryB(resB.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDashboard();
  }, []);

  const activeSummary =
    scope === 'A' ? summaryA : scope === 'B' ? summaryB : summaryAll;

  const totalCombinedRevenue = Math.max(0, summaryAll?.netSales || 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            Financial & Operations Dashboard
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Live progress and profits across {summaryA?.divisionName || 'Admin 1'} and{' '}
            {summaryB?.divisionName || 'Admin 2'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setScope('CONSOLIDATED')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                scope === 'CONSOLIDATED' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              All Combined
            </button>
            <button
              type="button"
              onClick={() => setScope('A')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                scope === 'A' ? 'bg-white text-teal-800 shadow-xs' : 'text-slate-600'
              }`}
            >
              {summaryA?.divisionName || 'Admin 1'}
            </button>
            <button
              type="button"
              onClick={() => setScope('B')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                scope === 'B' ? 'bg-white text-indigo-800 shadow-xs' : 'text-slate-600'
              }`}
            >
              {summaryB?.divisionName || 'Admin 2'}
            </button>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('waiters')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Add Cashier / Waiter
          </button>
          <button
            type="button"
            onClick={loadDashboard}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
          {error}
        </div>
      )}

      {loading || !activeSummary || !summaryA || !summaryB ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          {/* Two-Business Progress Comparison */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-teal-700" />
                <h3 className="text-sm font-bold text-slate-900">
                  Two-Business Progress Comparison
                </h3>
              </div>
              <span className="text-xs text-slate-500">
                Combined Net Sales:{' '}
                <strong className="font-mono tabular-nums text-slate-900">
                  {formatMoney(summaryAll?.netSales || 0, sym)}
                </strong>{' '}
                · Combined Net Profit:{' '}
                <strong
                  className={`font-mono tabular-nums ${
                    (summaryAll?.netProfit || 0) >= 0 ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {formatMoney(summaryAll?.netProfit || 0, sym)}
                </strong>
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[
                {
                  key: 'A' as const,
                  data: summaryA,
                  accentBar: 'bg-teal-700',
                  accentRing: scope === 'A' ? 'border-teal-600 ring-1 ring-teal-600' : 'border-slate-200',
                },
                {
                  key: 'B' as const,
                  data: summaryB,
                  accentBar: 'bg-indigo-700',
                  accentRing: scope === 'B' ? 'border-indigo-600 ring-1 ring-indigo-600' : 'border-slate-200',
                },
              ].map(({ key, data, accentBar, accentRing }) => {
                const revenueShare =
                  totalCombinedRevenue > 0
                    ? Math.min(100, Math.max(0, Math.round((data.netSales / totalCombinedRevenue) * 100)))
                    : 0;
                const profitMargin =
                  data.netSales > 0
                    ? Math.round((data.netProfit / data.netSales) * 1000) / 10
                    : 0;

                return (
                  <div
                    key={key}
                    className={`rounded-lg border p-4 bg-slate-50/50 space-y-3 transition-all ${accentRing}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-slate-900">{data.divisionName}</div>
                        <div className="text-xs text-slate-500 tabular-nums">
                          {revenueShare}% of total sales · Margin {profitMargin}%
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setScope(scope === key ? 'CONSOLIDATED' : key)}
                        className="px-2.5 py-1 text-xs font-semibold border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-md cursor-pointer"
                      >
                        {scope === key ? 'Show All' : `Inspect ${data.divisionName}`}
                      </button>
                    </div>

                    <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className={`h-full ${accentBar} transition-all`}
                        style={{ width: `${revenueShare}%` }}
                      />
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-xs">
                      <div>
                        <div className="text-slate-500">Net Sales</div>
                        <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                          {formatMoney(data.netSales, sym)}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">COGS</div>
                        <div className="font-mono tabular-nums font-semibold text-slate-700 mt-0.5">
                          {formatMoney(data.totalCogs, sym)}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Expenses</div>
                        <div className="font-mono tabular-nums font-semibold text-amber-700 mt-0.5">
                          {formatMoney(data.totalExpenses, sym)}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Net Profit</div>
                        <div
                          className={`font-mono tabular-nums font-bold mt-0.5 ${
                            data.netProfit >= 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {formatMoney(data.netProfit, sym)}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 text-xs text-slate-600">
                      <span>
                        Stock Value:{' '}
                        <strong className="font-mono tabular-nums text-slate-900">
                          {formatMoney(data.inventoryValue, sym)}
                        </strong>
                      </span>
                      <span>
                        Today:{' '}
                        <strong className="font-mono tabular-nums text-slate-900">
                          {formatMoney(data.salesToday, sym)}
                        </strong>
                      </span>
                      <span className={data.lowStockCount > 0 ? 'text-red-700 font-medium' : ''}>
                        {data.lowStockCount} low stock
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Primary KPI Grid for Active Scope */}
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-800">
              Detailed Breakdown · {activeSummary.divisionName}
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-500">Sales Today</div>
              <div className="mt-1.5 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {formatMoney(activeSummary.salesToday, sym)}
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                This Week: {formatMoney(activeSummary.salesThisWeek, sym)}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-500">Sales This Month</div>
              <div className="mt-1.5 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {formatMoney(activeSummary.salesThisMonth, sym)}
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                Net Sales (All Time): {formatMoney(activeSummary.netSales, sym)}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-500">Total Expenses</div>
              <div className="mt-1.5 text-2xl font-bold text-amber-700 font-mono tabular-nums">
                {formatMoney(activeSummary.totalExpenses, sym)}
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                Purchases: {formatMoney(activeSummary.totalPurchases, sym)}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-500">Net Profit</div>
              <div
                className={`mt-1.5 text-2xl font-bold font-mono tabular-nums ${
                  activeSummary.netProfit >= 0 ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {formatMoney(activeSummary.netProfit, sym)}
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                Gross Profit: {formatMoney(activeSummary.grossProfit, sym)}
              </div>
            </div>
          </div>

          {/* Secondary KPI Row */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-500">Current Inventory Cost Value</div>
              <div className="mt-1.5 text-xl font-bold text-slate-900 font-mono tabular-nums">
                {formatMoney(activeSummary.inventoryValue, sym)}
              </div>
              <div className="mt-2 flex items-center justify-between text-xs">
                <span
                  className={
                    activeSummary.lowStockCount > 0 ? 'text-red-700 font-medium' : 'text-slate-500'
                  }
                >
                  {activeSummary.lowStockCount} low-stock product(s)
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate('inventory')}
                  className="text-teal-700 hover:underline font-medium cursor-pointer"
                >
                  Open Inventory
                </button>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-500">Outstanding Balances</div>
              <div className="mt-2 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-600">Credit Sales Receivables</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {formatMoney(activeSummary.outstandingSalesBalance, sym)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Waiter Accountability Due</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {formatMoney(activeSummary.outstandingWaiterBalance, sym)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Supplier Payables</span>
                  <span className="font-mono tabular-nums font-semibold text-amber-700">
                    {formatMoney(activeSummary.outstandingSupplierBalance, sym)}
                  </span>
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="text-xs font-medium text-slate-500">Payment Breakdown</div>
              <div className="mt-2 space-y-2 text-xs">
                {(['cash', 'mpesa'] as const).map((method) => (
                  <div key={method} className="flex justify-between">
                    <span className="text-slate-600 font-medium">
                      {method === 'mpesa' ? 'M-Pesa' : 'Cash'}
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      {formatMoney(activeSummary.paymentBreakdown[method] || 0, sym)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Low Stock Alerts & Recent Sales */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Low-Stock Products</h3>
                <span className="text-xs text-slate-500 tabular-nums">
                  {activeSummary.lowStockCount} flagged
                </span>
              </div>
              {activeSummary.lowStockProducts.length === 0 ? (
                <div className="p-6 text-sm text-slate-500">
                  All active products are above minimum stock levels.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="text-left py-2.5 px-4 font-medium">Product</th>
                        <th className="text-right py-2.5 px-4 font-medium">On Hand</th>
                        <th className="text-right py-2.5 px-4 font-medium">Min Level</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeSummary.lowStockProducts.slice(0, 8).map((p) => (
                        <tr key={p.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-slate-900 flex items-center gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              <span>{p.name}</span>
                            </div>
                            <div className="text-[11px] text-slate-500 pl-5">
                              {p.division_name || (p.division_id === 2 ? 'Admin 2' : 'Admin 1')}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-red-700 font-medium">
                            {p.is_bottle
                              ? `${p.available_bottles} btl (${p.stock_quantity}ml)`
                              : `${p.stock_quantity} ${p.unit_name}`}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                            {p.is_bottle
                              ? `${p.min_stock_level}ml`
                              : `${p.min_stock_level} ${p.unit_name}`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Recent Transactions</h3>
                <button
                  type="button"
                  onClick={() => onNavigate('pos')}
                  className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                >
                  Open POS Terminal
                </button>
              </div>
              {activeSummary.recentSales.length === 0 ? (
                <div className="p-6 text-sm text-slate-500">
                  No sales recorded yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="text-left py-2.5 px-4 font-medium">Receipt</th>
                        <th className="text-left py-2.5 px-4 font-medium">Served By / Status</th>
                        <th className="text-right py-2.5 px-4 font-medium">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeSummary.recentSales.map((s) => (
                        <tr key={s.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4">
                            <div className="font-mono text-xs font-semibold text-slate-900">
                              {s.receipt_number}
                            </div>
                            <div className="text-xs text-slate-500">{formatDateTime(s.created_at)}</div>
                          </td>
                          <td className="py-2.5 px-4 text-xs text-slate-600">
                            <span>{s.cashier_name}</span>
                            <span aria-hidden="true"> · </span>
                            <span className="capitalize">{s.status.replace('_', ' ')}</span>
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {formatMoney(s.total_amount, sym)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
