import React, { useEffect, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { apiFetch, downloadCsvReport } from '../lib/api.ts';
import type { BusinessDivision, DivisionScope, SystemSettings } from '../types/pos.ts';

interface ReportsViewProps {
  settings: SystemSettings;
}

const REPORT_LIST = [
  { id: 'daily_sales', label: '1. Daily Sales' },
  { id: 'weekly_sales', label: '2. Weekly Sales' },
  { id: 'monthly_sales', label: '3. Monthly Sales' },
  { id: 'annual_sales', label: '4. Annual Sales' },
  { id: 'product_performance', label: '5. Product Performance' },
  { id: 'inventory_valuation', label: '6. Inventory Valuation' },
  { id: 'stock_movement', label: '7. Stock Movement' },
  { id: 'expenses', label: '8. Expenses' },
  { id: 'purchases', label: '9. Purchases' },
  { id: 'profit_and_loss', label: '10. Profit & Loss' },
  { id: 'payment_methods', label: '11. Payment Methods' },
  { id: 'waiter_accountability', label: '12. Waiter Accountability' },
  { id: 'cash_reconciliation', label: '13. Cash Reconciliation' },
  { id: 'outstanding_balances', label: '14. Outstanding Balances' },
] as const;

interface ReportPayload {
  title: string;
  scope: string;
  divisionName: string;
  columns: string[];
  rows: Array<Array<string | number>>;
  totals?: Record<string, number>;
}

export default function ReportsView({ settings }: ReportsViewProps) {
  const [reportType, setReportType] = useState<string>('daily_sales');
  const [scope, setScope] = useState<DivisionScope>('CONSOLIDATED');
  const [divisions, setDivisions] = useState<BusinessDivision[]>([]);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [report, setReport] = useState<ReportPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch<{ divisions: BusinessDivision[] }>('/api/divisions')
      .then((res) => setDivisions(res.divisions))
      .catch(() => {});
  }, []);

  function buildQuery() {
    const params = new URLSearchParams({ scope });
    if (fromDate) params.set('from', `${fromDate}T00:00:00.000Z`);
    if (toDate) params.set('to', `${toDate}T23:59:59.999Z`);
    return params.toString();
  }

  async function loadReport() {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ report: ReportPayload }>(
        `/api/reports/${reportType}?${buildQuery()}`,
      );
      setReport(res.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load report.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadReport();
  }, [reportType, scope, fromDate, toDate]);

  async function handleExportCsv() {
    setError('');
    try {
      await downloadCsvReport(
        `/api/reports/${reportType}/csv?${buildQuery()}`,
        `galaxy_inn_${reportType}.csv`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSV export failed.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            Financial & Operational Reports
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            14 accounting and inventory reports with date range filtering, CSV export, and printable
            PDF layout
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 text-slate-800 hover:bg-slate-50 rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print / PDF
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 md:grid-cols-4 gap-3 no-print">
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Business / Owner</label>
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value as DivisionScope)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="CONSOLIDATED">All Businesses (Combined)</option>
            <option value="A">
              {divisions.find((d) => d.code === 'A')?.name || 'Admin 1'}
            </option>
            <option value="B">
              {divisions.find((d) => d.code === 'B')?.name || 'Admin 2'}
            </option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Report Type</label>
          <select
            value={reportType}
            onChange={(e) => setReportType(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            {REPORT_LIST.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">From Date</label>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">To Date</label>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700 no-print">
          {error}
        </div>
      )}

      {/* Printable Report Surface */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden print-container">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              {settings.business_name} · {report?.divisionName || 'All Businesses'}
            </div>
            <h3 className="text-lg font-bold text-slate-900">{report?.title || 'Loading...'}</h3>
          </div>
          <div className="text-xs text-slate-500 font-mono">
            {fromDate || toDate
              ? `Range: ${fromDate || 'Start'} to ${toDate || 'Present'}`
              : 'All Recorded Dates'}
          </div>
        </div>

        {loading ? (
          <div className="p-8 text-sm text-slate-500">Generating report...</div>
        ) : !report || report.rows.length === 0 ? (
          <div className="p-8 text-sm text-slate-500">
            No records matched the selected date range.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                <tr>
                  {report.columns.map((col, idx) => (
                    <th
                      key={idx}
                      className={`py-3 px-4 font-semibold ${
                        idx === 0 ? 'text-left' : 'text-left'
                      }`}
                    >
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.rows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-slate-50">
                    {row.map((cell, cIdx) => {
                      const isNum = typeof cell === 'number';
                      return (
                        <td
                          key={cIdx}
                          className={`py-2.5 px-4 text-xs ${
                            isNum ? 'font-mono tabular-nums text-slate-900' : 'text-slate-700'
                          }`}
                        >
                          {isNum
                            ? cell.toLocaleString('en-US', {
                                minimumFractionDigits: Number.isInteger(cell) ? 0 : 2,
                                maximumFractionDigits: 2,
                              })
                            : String(cell)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
