import React, { useEffect, useState } from 'react';
import { apiFetch, formatDateTime, formatMoney } from '../lib/api.ts';
import type {
  CashMovement,
  CashSession,
  Reconciliation,
  SystemSettings,
} from '../types/pos.ts';

interface CashViewProps {
  settings: SystemSettings;
}

interface CashStateResponse {
  openSession: CashSession | null;
  liveSummary: {
    openingCash: number;
    cashSales: number;
    waiterCash: number;
    cashReceived: number;
    cashExpenses: number;
    cashWithdrawals: number;
    cashDeposits: number;
    cashRefunds: number;
    expectedClosing: number;
  } | null;
  movements: CashMovement[];
  sessions: CashSession[];
  reconciliations: Reconciliation[];
}

export default function CashView({ settings }: CashViewProps) {
  const [cashState, setCashState] = useState<CashStateResponse | null>(null);
  const [openingBalance, setOpeningBalance] = useState('0');
  const [openNotes, setOpenNotes] = useState('');
  const [moveType, setMoveType] = useState<'deposit' | 'withdrawal'>('deposit');
  const [moveAmount, setMoveAmount] = useState('');
  const [moveDesc, setMoveDesc] = useState('');
  const [actualCash, setActualCash] = useState('');
  const [closeNotes, setCloseNotes] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const sym = settings.currency_symbol || 'KES';

  async function loadCashState() {
    try {
      const res = await apiFetch<CashStateResponse>('/api/cash/1');
      setCashState(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load cash drawer state.');
    }
  }

  useEffect(() => {
    loadCashState();
  }, []);

  async function handleOpenSession(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await apiFetch('/api/cash/1/open', {
        method: 'POST',
        body: JSON.stringify({
          opening_balance: Number(openingBalance) || 0,
          notes: openNotes,
        }),
      });
      setOpeningBalance('0');
      setOpenNotes('');
      setSuccess('Cash drawer session opened.');
      await loadCashState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open session.');
    }
  }

  async function handleMovement(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await apiFetch('/api/cash/1/movement', {
        method: 'POST',
        body: JSON.stringify({
          movement_type: moveType,
          amount: Number(moveAmount),
          description: moveDesc,
        }),
      });
      setMoveAmount('');
      setMoveDesc('');
      setSuccess(`Cash ${moveType} recorded.`);
      await loadCashState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cash movement failed.');
    }
  }

  async function handleCloseReconcile(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await apiFetch('/api/cash/1/close', {
        method: 'POST',
        body: JSON.stringify({
          actual_cash: Number(actualCash),
          notes: closeNotes,
        }),
      });
      setActualCash('');
      setCloseNotes('');
      setSuccess('Cash session closed and reconciliation saved.');
      await loadCashState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reconciliation failed.');
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-900">
          Cash Management & Reconciliation
        </h2>
        <p className="text-sm text-slate-500 mt-0.5">
          Cash drawer float tracking, deposits/withdrawals, and daily shift reconciliation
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

      {cashState && (
        <>
          {!cashState.openSession ? (
            <form
              onSubmit={handleOpenSession}
              className="bg-white border border-slate-200 rounded-lg p-6 max-w-lg space-y-4"
            >
              <h3 className="text-base font-bold text-slate-900">
                Open Cash Session
              </h3>
              <p className="text-xs text-slate-500">
                No cash drawer is currently open. Enter the starting cash float to begin tracking
                cash sales, waiter cash payments, expenses, deposits, and withdrawals.
              </p>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Opening Cash Balance ({sym})
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={openingBalance}
                  onChange={(e) => setOpeningBalance(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <input
                  type="text"
                  value={openNotes}
                  onChange={(e) => setOpenNotes(e.target.value)}
                  placeholder="Shift start note (optional)"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                className="px-5 py-2.5 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-lg cursor-pointer"
              >
                Open Cash Drawer
              </button>
            </form>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Live Cash Formula Summary */}
              <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div className="border-b border-slate-200 pb-3">
                  <div className="text-xs text-emerald-700 font-semibold">
                    Active Cash Drawer
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Opened {formatDateTime(cashState.openSession.opened_at)} by{' '}
                    {cashState.openSession.opened_by}
                  </div>
                </div>

                {cashState.liveSummary && (
                  <div className="space-y-2 text-sm">
                    <div className="flex justify-between">
                      <span className="text-slate-600">Opening Cash</span>
                      <span className="font-mono tabular-nums">
                        {formatMoney(cashState.liveSummary.openingCash, sym)}
                      </span>
                    </div>
                    <div className="flex justify-between text-emerald-700">
                      <span>+ Cash Received (Sales & Waiters)</span>
                      <span className="font-mono tabular-nums">
                        +{formatMoney(cashState.liveSummary.cashReceived, sym)}
                      </span>
                    </div>
                    <div className="flex justify-between text-emerald-700">
                      <span>+ Cash Deposits</span>
                      <span className="font-mono tabular-nums">
                        +{formatMoney(cashState.liveSummary.cashDeposits, sym)}
                      </span>
                    </div>
                    <div className="flex justify-between text-red-700">
                      <span>- Cash Expenses</span>
                      <span className="font-mono tabular-nums">
                        -{formatMoney(cashState.liveSummary.cashExpenses, sym)}
                      </span>
                    </div>
                    <div className="flex justify-between text-red-700">
                      <span>- Cash Withdrawals</span>
                      <span className="font-mono tabular-nums">
                        -{formatMoney(cashState.liveSummary.cashWithdrawals, sym)}
                      </span>
                    </div>
                    {cashState.liveSummary.cashRefunds > 0 && (
                      <div className="flex justify-between text-red-700">
                        <span>- Cash Refunds</span>
                        <span className="font-mono tabular-nums">
                          -{formatMoney(cashState.liveSummary.cashRefunds, sym)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between pt-2.5 border-t border-slate-200 text-base font-bold text-slate-900">
                      <span>Expected Closing Cash</span>
                      <span className="font-mono tabular-nums">
                        {formatMoney(cashState.liveSummary.expectedClosing, sym)}
                      </span>
                    </div>
                  </div>
                )}

                <form
                  onSubmit={handleCloseReconcile}
                  className="pt-4 border-t border-slate-200 space-y-3"
                >
                  <h4 className="text-xs font-semibold text-slate-900">
                    Close & Reconcile Cash Drawer
                  </h4>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Actual Counted Cash ({sym}) *
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      required
                      value={actualCash}
                      onChange={(e) => setActualCash(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Reconciliation Notes
                    </label>
                    <input
                      type="text"
                      value={closeNotes}
                      onChange={(e) => setCloseNotes(e.target.value)}
                      placeholder="Explain any variance if applicable"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    Close Session & Record Reconciliation
                  </button>
                </form>
              </div>

              {/* Cash Deposit / Withdrawal & Movements */}
              <div className="lg:col-span-7 space-y-5">
                <form
                  onSubmit={handleMovement}
                  className="bg-white border border-slate-200 rounded-lg p-5 space-y-3"
                >
                  <h3 className="text-sm font-semibold text-slate-900">
                    Record Cash Deposit or Withdrawal
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <select
                      value={moveType}
                      onChange={(e) => setMoveType(e.target.value as 'deposit' | 'withdrawal')}
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="deposit">Cash Deposit (+)</option>
                      <option value="withdrawal">Cash Withdrawal (-)</option>
                    </select>
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      required
                      placeholder={`Amount (${sym})`}
                      value={moveAmount}
                      onChange={(e) => setMoveAmount(e.target.value)}
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Reason / Description"
                      value={moveDesc}
                      onChange={(e) => setMoveDesc(e.target.value)}
                      className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      className="px-4 py-2 bg-teal-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      Record Cash Movement
                    </button>
                  </div>
                </form>

                <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                  <div className="px-5 py-3 border-b border-slate-200 text-sm font-semibold text-slate-900">
                    Session Cash Movements
                  </div>
                  <div className="overflow-x-auto max-h-72 overflow-y-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="text-left py-2.5 px-4 font-medium">Time</th>
                          <th className="text-left py-2.5 px-4 font-medium">Type</th>
                          <th className="text-left py-2.5 px-4 font-medium">Description</th>
                          <th className="text-right py-2.5 px-4 font-medium">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {cashState.movements.map((m) => (
                          <tr key={m.id}>
                            <td className="py-2.5 px-4 text-xs text-slate-500 whitespace-nowrap">
                              {formatDateTime(m.created_at)}
                            </td>
                            <td className="py-2.5 px-4 text-xs capitalize">
                              {m.movement_type.replace('_', ' ')}
                            </td>
                            <td className="py-2.5 px-4 text-xs text-slate-700">{m.description}</td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs font-semibold">
                              {formatMoney(m.amount, sym)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Reconciliation History */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                Reconciliation History
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left py-3 px-4 font-medium">Date</th>
                    <th className="text-right py-3 px-4 font-medium">Opening</th>
                    <th className="text-right py-3 px-4 font-medium">Cash In</th>
                    <th className="text-right py-3 px-4 font-medium">Expenses</th>
                    <th className="text-right py-3 px-4 font-medium">Withdrawals</th>
                    <th className="text-right py-3 px-4 font-medium">Deposits</th>
                    <th className="text-right py-3 px-4 font-medium">Expected</th>
                    <th className="text-right py-3 px-4 font-medium">Actual</th>
                    <th className="text-right py-3 px-4 font-medium">Difference</th>
                    <th className="text-left py-3 px-4 font-medium">By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cashState.reconciliations.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-8 text-center text-slate-500">
                        No cash reconciliations recorded yet.
                      </td>
                    </tr>
                  ) : (
                    cashState.reconciliations.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                          {formatDateTime(r.reconciliation_date)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                          {formatMoney(r.opening_cash, sym)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                          {formatMoney(r.cash_sales, sym)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                          {formatMoney(r.cash_expenses, sym)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                          {formatMoney(r.cash_withdrawals, sym)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                          {formatMoney(r.cash_deposits, sym)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-medium">
                          {formatMoney(r.expected_cash, sym)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-medium">
                          {formatMoney(r.actual_cash, sym)}
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono tabular-nums text-xs font-bold ${
                            r.difference === 0
                              ? 'text-emerald-700'
                              : r.difference < 0
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {formatMoney(r.difference, sym)}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">{r.reconciled_by}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
