import React, { useEffect, useState } from 'react';
import { apiFetch, formatMoney } from '../lib/api.ts';
import type {
  BusinessDivision,
  Expense,
  ExpenseCategory,
  PaymentMethod,
  SystemSettings,
} from '../types/pos.ts';

interface ExpensesViewProps {
  settings: SystemSettings;
}

export default function ExpensesView({ settings }: ExpensesViewProps) {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [divisions, setDivisions] = useState<BusinessDivision[]>([]);
  const [divisionId, setDivisionId] = useState('1');
  const [ownerFilter, setOwnerFilter] = useState('all');
  const [categoryName, setCategoryName] = useState('Electricity');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [expenseDate, setExpenseDate] = useState(new Date().toISOString().slice(0, 10));
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [responsiblePerson, setResponsiblePerson] = useState('');
  const [referenceCode, setReferenceCode] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Adjustment modal (immutable corrections)
  const [adjustTarget, setAdjustTarget] = useState<Expense | null>(null);
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustReason, setAdjustReason] = useState('');

  const sym = settings.currency_symbol || 'KES';

  async function loadAll() {
    try {
      const [eRes, cRes, dRes] = await Promise.all([
        apiFetch<{ expenses: Expense[] }>('/api/expenses'),
        apiFetch<{ categories: ExpenseCategory[] }>('/api/expense-categories'),
        apiFetch<{ divisions: BusinessDivision[] }>('/api/divisions'),
      ]);
      setExpenses(eRes.expenses);
      setCategories(cRes.categories);
      setDivisions(dRes.divisions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load expenses.');
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await apiFetch('/api/expenses', {
        method: 'POST',
        body: JSON.stringify({
          division_id: Number(divisionId) || 1,
          category_name: categoryName,
          description,
          amount: Number(amount),
          expense_date: expenseDate,
          payment_method: paymentMethod,
          responsible_person: responsiblePerson,
          reference_code: referenceCode,
        }),
      });
      setDescription('');
      setAmount('');
      setReferenceCode('');
      setSuccess('Expense recorded in ledger.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record expense.');
    }
  }

  async function handleAdjustSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!adjustTarget) return;
    setError('');
    try {
      await apiFetch('/api/expenses', {
        method: 'POST',
        body: JSON.stringify({
          division_id: adjustTarget.division_id || 1,
          category_name: adjustTarget.category_name,
          description: `Adjustment to #${adjustTarget.id}: ${adjustReason}`,
          amount: Number(adjustAmount),
          expense_date: new Date().toISOString().slice(0, 10),
          payment_method: adjustTarget.payment_method,
          responsible_person: adjustTarget.responsible_person,
          is_adjustment: true,
          adjustment_of_id: adjustTarget.id,
        }),
      });
      setAdjustTarget(null);
      setAdjustAmount('');
      setAdjustReason('');
      setSuccess('Adjustment transaction recorded.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Adjustment failed.');
    }
  }

  const filteredExpenses =
    ownerFilter === 'all'
      ? expenses
      : expenses.filter((ex) => String(ex.division_id) === ownerFilter);
  const totalFiltered = filteredExpenses.reduce((s, e) => s + e.amount, 0);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-900">Expense Management</h2>
        <p className="text-sm text-slate-500 mt-0.5">
          Record operational expenses with immutable audit-safe adjustment entries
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5 space-y-3.5"
        >
          <h3 className="text-sm font-semibold text-slate-900">Record New Expense</h3>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Business / Owner *
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(divisions.length > 0
                ? divisions
                : [
                    { id: 1, name: 'Admin 1' },
                    { id: 2, name: 'Admin 2' },
                  ]
              ).map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setDivisionId(String(d.id))}
                  className={`py-2 px-3 text-xs font-semibold rounded-lg border cursor-pointer transition-colors ${
                    divisionId === String(d.id)
                      ? 'bg-teal-700 border-teal-700 text-white'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {d.name}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Category *</label>
              <select
                value={categoryName}
                onChange={(e) => setCategoryName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date *</label>
              <input
                type="date"
                required
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Description *</label>
            <input
              type="text"
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Monthly power token / generator fuel"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Amount ({sym}) *
              </label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Method *</label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="cash">Cash</option>
                <option value="mpesa">M-Pesa</option>
                <option value="bank_transfer">Bank Transfer</option>
                <option value="card">Card</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Responsible Person *
            </label>
            <input
              type="text"
              required
              value={responsiblePerson}
              onChange={(e) => setResponsiblePerson(e.target.value)}
              placeholder="Staff or manager name"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Receipt / Reference #
            </label>
            <input
              type="text"
              value={referenceCode}
              onChange={(e) => setReferenceCode(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <button
            type="submit"
            className="w-full py-2.5 px-4 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-lg cursor-pointer"
          >
            Save Expense
          </button>
        </form>

        <div className="lg:col-span-8 space-y-3">
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setOwnerFilter('all')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                  ownerFilter === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                All ({expenses.length})
              </button>
              {divisions.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setOwnerFilter(String(d.id))}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                    ownerFilter === String(d.id)
                      ? 'bg-teal-700 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {d.name}
                </button>
              ))}
            </div>
            <div className="text-xs text-slate-600">
              Total Expenses:{' '}
              <span className="font-mono tabular-nums font-bold text-slate-900">
                {formatMoney(totalFiltered, sym)}
              </span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left py-3 px-4 font-medium">Date</th>
                    <th className="text-left py-3 px-4 font-medium">Business</th>
                    <th className="text-left py-3 px-4 font-medium">Category & Details</th>
                    <th className="text-left py-3 px-4 font-medium">Responsible</th>
                    <th className="text-right py-3 px-4 font-medium">Amount</th>
                    <th className="text-right py-3 px-4 font-medium">Correction</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredExpenses.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        No expenses recorded for this selection.
                      </td>
                    </tr>
                  ) : (
                    filteredExpenses.map((ex) => (
                      <tr key={ex.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 text-xs font-mono text-slate-600">
                          {ex.expense_date}
                        </td>
                        <td className="py-3 px-4 text-xs font-semibold text-slate-800">
                          {ex.division_name || (ex.division_id === 2 ? 'Admin 2' : 'Admin 1')}
                        </td>
                        <td className="py-3 px-4">
                          <div className="text-xs font-semibold text-slate-900">
                            {ex.category_name}
                            {ex.is_adjustment ? ' (Adjustment)' : ''}
                          </div>
                          <div className="text-xs text-slate-500">{ex.description}</div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          <div>{ex.responsible_person}</div>
                          <div className="uppercase text-[11px] text-slate-400">
                            {ex.payment_method.replace('_', ' ')}
                          </div>
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono tabular-nums font-semibold ${
                            ex.amount < 0 ? 'text-emerald-700' : 'text-slate-900'
                          }`}
                        >
                          {formatMoney(ex.amount, sym)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          {!ex.is_adjustment && (
                            <button
                              type="button"
                              onClick={() => setAdjustTarget(ex)}
                              className="text-xs font-medium text-amber-700 hover:underline cursor-pointer"
                            >
                              Adjust
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {adjustTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleAdjustSubmit}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              Adjustment Entry · Expense #{adjustTarget.id}
            </h3>
            <p className="text-xs text-slate-500">
              Financial records are immutable. Enter a negative amount (e.g. -500) to reverse an
              overcharge or positive amount to add an undercharge.
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Adjustment Amount ({sym})
              </label>
              <input
                type="number"
                step="0.01"
                required
                value={adjustAmount}
                onChange={(e) => setAdjustAmount(e.target.value)}
                placeholder="e.g. -500"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Reason *</label>
              <input
                type="text"
                required
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold bg-amber-600 text-white rounded-lg cursor-pointer"
              >
                Record Adjustment
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
