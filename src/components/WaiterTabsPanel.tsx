import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  RotateCcw,
  ShoppingBag,
  Users,
} from 'lucide-react';
import { apiFetch, formatDateTime, formatMoney } from '../lib/api.ts';
import type { SystemSettings, Waiter, WaiterOrder, WaiterOrderItem } from '../types/pos.ts';

interface WaiterTabsPanelProps {
  settings: SystemSettings;
  onDataChanged?: () => void;
  onBackToPos?: () => void;
}

type PayMode = 'cash' | 'mpesa' | 'both';

export default function WaiterTabsPanel({
  settings,
  onDataChanged,
  onBackToPos,
}: WaiterTabsPanelProps) {
  const [waiters, setWaiters] = useState<Waiter[]>([]);
  const [orders, setOrders] = useState<WaiterOrder[]>([]);
  const [focusedWaiterId, setFocusedWaiterId] = useState<number | null>(null);
  const [filterMode, setFilterMode] = useState<'all' | 'pending'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Item-by-item qty selection keyed by waiter_order_item_id
  const [selectedItemQty, setSelectedItemQty] = useState<Record<number, number>>({});

  // Payment modal (either 'items' for selected one-by-one items, or 'all' for full waiter tab)
  const [payModal, setPayModal] = useState<{
    mode: 'items' | 'all';
    waiter: Waiter;
    totalDue: number;
    items: Array<{ waiter_order_item_id: number; quantity: number; label: string; amount: number }>;
  } | null>(null);
  const [payMethodMode, setPayMethodMode] = useState<PayMode>('cash');
  const [cashAmount, setCashAmount] = useState('');
  const [mpesaAmount, setMpesaAmount] = useState('');
  const [mpesaRef, setMpesaRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Return unopened drink modal
  const [returnTarget, setReturnTarget] = useState<WaiterOrder | null>(null);
  const [returnQtyMap, setReturnQtyMap] = useState<Record<number, string>>({});
  const [returnReason, setReturnReason] = useState('');

  const sym = settings.currency_symbol || 'KES';

  async function loadTabs() {
    setLoading(true);
    try {
      const [wRes, oRes] = await Promise.all([
        apiFetch<{ waiters: Waiter[] }>('/api/waiters'),
        apiFetch<{ orders: WaiterOrder[] }>('/api/waiter-orders'),
      ]);
      setWaiters(wRes.waiters.filter((w) => w.active));
      setOrders(oRes.orders);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load waiter tabs.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadTabs();
  }, []);

  const waiterSummaries = useMemo(() => {
    return waiters
      .map((w) => {
        const allOrders = orders.filter((o) => o.waiter_id === w.id);
        const pendingOrders = allOrders.filter((o) => o.balance_due > 0);
        const totalDue =
          Math.round(pendingOrders.reduce((s, o) => s + o.balance_due, 0) * 100) / 100;
        const unpaidItems: Array<{ order: WaiterOrder; item: WaiterOrderItem; unpaidQty: number }> =
          [];
        for (const ord of pendingOrders) {
          for (const it of ord.items ?? []) {
            const unpaidQty = Math.max(
              0,
              Math.round((it.qty_sold - (it.qty_paid || 0)) * 10000) / 10000,
            );
            if (unpaidQty > 0) {
              unpaidItems.push({ order: ord, item: it, unpaidQty });
            }
          }
        }
        return { waiter: w, allOrders, pendingOrders, unpaidItems, totalDue };
      })
      .sort((a, b) => b.totalDue - a.totalDue || a.waiter.name.localeCompare(b.waiter.name));
  }, [waiters, orders]);

  const visibleWaiterBoxes = useMemo(() => {
    if (filterMode === 'pending') {
      return waiterSummaries.filter((w) => w.totalDue > 0);
    }
    return waiterSummaries;
  }, [waiterSummaries, filterMode]);

  const focusedEntry = useMemo(
    () => waiterSummaries.find((w) => w.waiter.id === focusedWaiterId) ?? null,
    [waiterSummaries, focusedWaiterId],
  );

  function openPaySelectedModal(
    waiter: Waiter,
    unpaidItems: Array<{ order: WaiterOrder; item: WaiterOrderItem; unpaidQty: number }>,
  ) {
    setError('');
    const chosen = unpaidItems
      .map((entry) => {
        const qty = Math.min(entry.unpaidQty, selectedItemQty[entry.item.id] || 0);
        if (qty <= 0) return null;
        return {
          waiter_order_item_id: entry.item.id,
          quantity: qty,
          label: `${qty}x ${entry.item.product_name} (${entry.item.unit_label})`,
          amount: Math.round(qty * entry.item.unit_price * 100) / 100,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (chosen.length === 0) {
      setError(`Select at least one drink under ${waiter.name} to pay back.`);
      return;
    }

    const total = Math.round(chosen.reduce((s, x) => s + x.amount, 0) * 100) / 100;
    setPayMethodMode('cash');
    setCashAmount(total.toFixed(2));
    setMpesaAmount('');
    setMpesaRef('');
    setPayNotes('');
    setPayModal({ mode: 'items', waiter, totalDue: total, items: chosen });
  }

  function openPayAllModal(waiter: Waiter, totalDue: number) {
    setError('');
    setPayMethodMode('cash');
    setCashAmount(totalDue.toFixed(2));
    setMpesaAmount('');
    setMpesaRef('');
    setPayNotes('');
    setPayModal({ mode: 'all', waiter, totalDue, items: [] });
  }

  function openSingleItemPay(waiter: Waiter, item: WaiterOrderItem, qty: number) {
    setError('');
    const amount = Math.round(qty * item.unit_price * 100) / 100;
    setPayMethodMode('cash');
    setCashAmount(amount.toFixed(2));
    setMpesaAmount('');
    setMpesaRef('');
    setPayNotes('');
    setPayModal({
      mode: 'items',
      waiter,
      totalDue: amount,
      items: [
        {
          waiter_order_item_id: item.id,
          quantity: qty,
          label: `${qty}x ${item.product_name} (${item.unit_label})`,
          amount,
        },
      ],
    });
  }

  function handleMethodSwitch(mode: PayMode) {
    setPayMethodMode(mode);
    if (!payModal) return;
    if (mode === 'cash') {
      setCashAmount(payModal.totalDue.toFixed(2));
      setMpesaAmount('');
    } else if (mode === 'mpesa') {
      setCashAmount('');
      setMpesaAmount(payModal.totalDue.toFixed(2));
    } else {
      const half = Math.round((payModal.totalDue / 2) * 100) / 100;
      const rest = Math.round((payModal.totalDue - half) * 100) / 100;
      setCashAmount(half.toFixed(2));
      setMpesaAmount(rest.toFixed(2));
    }
  }

  async function handleConfirmPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!payModal) return;
    setError('');
    setSuccess('');

    const payments: Array<{ payment_method: 'cash' | 'mpesa'; amount: number; reference_code?: string }> = [];
    const cAmt = Math.round((Number(cashAmount) || 0) * 100) / 100;
    const mAmt = Math.round((Number(mpesaAmount) || 0) * 100) / 100;

    if (payMethodMode === 'cash') {
      payments.push({ payment_method: 'cash', amount: cAmt });
    } else if (payMethodMode === 'mpesa') {
      payments.push({ payment_method: 'mpesa', amount: mAmt, reference_code: mpesaRef.trim() });
    } else {
      if (cAmt > 0) payments.push({ payment_method: 'cash', amount: cAmt });
      if (mAmt > 0) {
        payments.push({ payment_method: 'mpesa', amount: mAmt, reference_code: mpesaRef.trim() });
      }
    }

    setSubmitting(true);
    try {
      if (payModal.mode === 'items') {
        await apiFetch('/api/waiter-orders/pay-items', {
          method: 'POST',
          body: JSON.stringify({
            waiter_id: payModal.waiter.id,
            items: payModal.items.map((x) => ({
              waiter_order_item_id: x.waiter_order_item_id,
              quantity: x.quantity,
            })),
            payments,
            notes: payNotes,
          }),
        });
        setSelectedItemQty((prev) => {
          const next = { ...prev };
          for (const x of payModal.items) delete next[x.waiter_order_item_id];
          return next;
        });
        setSuccess(
          `Collected ${formatMoney(payModal.totalDue, sym)} from ${payModal.waiter.name} for selected drink(s).`,
        );
      } else {
        await apiFetch(`/api/waiters/${payModal.waiter.id}/settle-all`, {
          method: 'POST',
          body: JSON.stringify({ payments, notes: payNotes }),
        });
        setSuccess(
          `Settled all pending drinks (${formatMoney(payModal.totalDue, sym)}) for ${payModal.waiter.name}.`,
        );
      }

      setPayModal(null);
      await loadTabs();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment collection failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReturnSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!returnTarget) return;
    setError('');
    try {
      const returns = Object.entries(returnQtyMap)
        .map(([id, qty]) => ({
          waiter_order_item_id: Number(id),
          quantity_returned: Number(qty) || 0,
        }))
        .filter((r) => r.quantity_returned > 0);
      if (returns.length === 0) {
        setError('Enter returned quantity for at least one drink.');
        return;
      }
      await apiFetch(`/api/waiter-orders/${returnTarget.id}/return`, {
        method: 'POST',
        body: JSON.stringify({ returns, reason: returnReason }),
      });
      setReturnTarget(null);
      setReturnQtyMap({});
      setReturnReason('');
      setSuccess('Unopened drinks returned to inventory.');
      await loadTabs();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to return drinks.');
    }
  }

  const totalAllWaitersDue = useMemo(
    () => Math.round(waiterSummaries.reduce((s, w) => s + w.totalDue, 0) * 100) / 100,
    [waiterSummaries],
  );

  return (
    <div className="space-y-4">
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

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-32 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : !focusedEntry ? (
        /* LEVEL 1: Clickable Waiter Summary Boxes */
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Users className="w-5 h-5 text-teal-700 shrink-0" />
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  Waiter Tabs (Select a Waiter)
                </div>
                <div className="text-xs text-slate-500">
                  Total to Return to Cashier:{' '}
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {formatMoney(totalAllWaitersDue, sym)}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setFilterMode('all')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap shrink-0 ${
                    filterMode === 'all'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All Waiters ({waiterSummaries.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterMode('pending')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap shrink-0 ${
                    filterMode === 'pending'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  With Balance ({waiterSummaries.filter((w) => w.totalDue > 0).length})
                </button>
              </div>
              {onBackToPos && (
                <button
                  type="button"
                  onClick={onBackToPos}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                >
                  <ShoppingBag className="w-3.5 h-3.5" />
                  POS Terminal
                </button>
              )}
            </div>
          </div>

          {visibleWaiterBoxes.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
              {waiters.length === 0
                ? 'No active waiters registered. Administrators can add waiters in Cashiers & Waiters.'
                : 'No waiters match the selected filter.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {visibleWaiterBoxes.map(({ waiter, allOrders, pendingOrders, unpaidItems, totalDue }) => (
                <button
                  key={waiter.id}
                  type="button"
                  onClick={() => {
                    setError('');
                    setFocusedWaiterId(waiter.id);
                  }}
                  className="text-left bg-white border border-slate-200 hover:border-teal-600 rounded-xl p-5 transition-colors cursor-pointer flex flex-col justify-between gap-4 min-h-[136px] group"
                >
                  <div className="flex items-start justify-between gap-3 w-full">
                    <div className="min-w-0">
                      <div className="text-base font-bold text-slate-900 truncate">
                        {waiter.name}
                      </div>
                      <div className="text-xs text-slate-500 font-mono mt-0.5">{waiter.code}</div>
                    </div>
                    <ChevronRight className="w-5 h-5 text-slate-400 group-hover:text-teal-700 shrink-0 mt-0.5 transition-transform group-hover:translate-x-0.5" />
                  </div>

                  <div>
                    <div className="text-xs text-slate-500">Amount to Return to Cashier</div>
                    <div
                      className={`text-2xl font-bold font-mono tabular-nums mt-0.5 ${
                        totalDue > 0 ? 'text-red-700' : 'text-emerald-700'
                      }`}
                    >
                      {formatMoney(totalDue, sym)}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500 w-full">
                    <span>
                      {totalDue > 0
                        ? `${pendingOrders.length} pending order(s) · ${unpaidItems.length} unpaid line(s)`
                        : `${allOrders.length} order(s) taken · Settled`}
                    </span>
                    <span className="font-semibold text-teal-700 whitespace-nowrap shrink-0">
                      View Details
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* LEVEL 2: Clicked Waiter Full Details & Orders */
        (() => {
          const { waiter, allOrders, pendingOrders, unpaidItems, totalDue } = focusedEntry;
          const selectedTotal =
            Math.round(
              unpaidItems.reduce((sum, entry) => {
                const qty = Math.min(entry.unpaidQty, selectedItemQty[entry.item.id] || 0);
                return sum + qty * entry.item.unit_price;
              }, 0) * 100,
            ) / 100;

          return (
            <div className="space-y-4">
              {/* Detail Header with Back Button */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setError('');
                      setFocusedWaiterId(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer whitespace-nowrap shrink-0 min-h-[40px]"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    All Waiters
                  </button>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-lg font-bold text-slate-900">{waiter.name}</h3>
                      <span className="text-xs font-mono text-slate-500">{waiter.code}</span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {allOrders.length} total order(s) taken · {pendingOrders.length} waiting
                      payment
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="mr-2">
                    <div className="text-[11px] text-slate-500">Total to Return</div>
                    <div
                      className={`text-xl font-bold font-mono tabular-nums ${
                        totalDue > 0 ? 'text-red-700' : 'text-emerald-700'
                      }`}
                    >
                      {formatMoney(totalDue, sym)}
                    </div>
                  </div>

                  {selectedTotal > 0 && (
                    <button
                      type="button"
                      onClick={() => openPaySelectedModal(waiter, unpaidItems)}
                      className="px-3.5 py-2.5 text-xs font-semibold bg-indigo-700 hover:bg-indigo-800 text-white rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Pay Selected ({formatMoney(selectedTotal, sym)})
                    </button>
                  )}

                  {totalDue > 0 && (
                    <button
                      type="button"
                      onClick={() => openPayAllModal(waiter, totalDue)}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Pay All ({formatMoney(totalDue, sym)})
                    </button>
                  )}
                </div>
              </div>

              {/* Unpaid Drinks One-by-One Payment Controls */}
              {unpaidItems.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900">
                        Drinks Waiting Payment (Pay One by One or Check Multiple)
                      </h4>
                      <p className="text-xs text-slate-500">
                        Pay individual drinks as customers settle or click Pay All above
                      </p>
                    </div>
                  </div>

                  {/* Mobile Compact Cards */}
                  <div className="sm:hidden divide-y divide-slate-100">
                    {unpaidItems.map(({ order, item, unpaidQty }) => {
                      const checkedQty = selectedItemQty[item.id] || 0;
                      const itemBalance = Math.round(unpaidQty * item.unit_price * 100) / 100;
                      return (
                        <div key={item.id} className="p-4 space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <label className="flex items-start gap-2.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checkedQty > 0}
                                onChange={(e) =>
                                  setSelectedItemQty((prev) => ({
                                    ...prev,
                                    [item.id]: e.target.checked ? unpaidQty : 0,
                                  }))
                                }
                                className="mt-0.5 rounded border-slate-300 text-teal-700 w-4 h-4"
                              />
                              <div>
                                <div className="text-sm font-semibold text-slate-900">
                                  {item.product_name}
                                </div>
                                <div className="text-xs text-slate-500">
                                  {item.unit_label} · {formatMoney(item.unit_price, sym)} ·{' '}
                                  <span className="font-mono">{order.order_number}</span>
                                </div>
                              </div>
                            </label>
                            <div className="text-right font-mono tabular-nums text-xs font-bold text-red-700 shrink-0">
                              {formatMoney(itemBalance, sym)}
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs text-slate-600">
                              <span>Unpaid: {unpaidQty}</span>
                              <span>· Pay Qty:</span>
                              <input
                                type="number"
                                min="0"
                                max={unpaidQty}
                                step="1"
                                value={checkedQty || ''}
                                placeholder="0"
                                onChange={(e) => {
                                  const v = Math.max(
                                    0,
                                    Math.min(unpaidQty, Number(e.target.value) || 0),
                                  );
                                  setSelectedItemQty((prev) => ({ ...prev, [item.id]: v }));
                                }}
                                className="w-16 px-2 py-1.5 text-xs text-right border border-slate-300 rounded font-mono tabular-nums"
                              />
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openSingleItemPay(waiter, item, 1)}
                                className="px-3 py-1.5 text-xs font-semibold bg-teal-700 text-white rounded-md cursor-pointer"
                              >
                                Pay 1
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setReturnTarget(order);
                                  setReturnQtyMap({});
                                }}
                                className="px-2.5 py-1.5 text-xs font-medium text-amber-800 border border-amber-300 rounded-md cursor-pointer"
                              >
                                Return
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop Table */}
                  <div className="hidden sm:block overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-white text-xs text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="py-2.5 px-4 text-left font-medium w-10">Sel</th>
                          <th className="py-2.5 px-4 text-left font-medium">Drink & Order</th>
                          <th className="py-2.5 px-4 text-right font-medium">Taken / Paid</th>
                          <th className="py-2.5 px-4 text-right font-medium">Unpaid</th>
                          <th className="py-2.5 px-4 text-right font-medium">Pay Qty</th>
                          <th className="py-2.5 px-4 text-right font-medium">Balance</th>
                          <th className="py-2.5 px-4 text-right font-medium">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {unpaidItems.map(({ order, item, unpaidQty }) => {
                          const checkedQty = selectedItemQty[item.id] || 0;
                          const itemBalance =
                            Math.round(unpaidQty * item.unit_price * 100) / 100;
                          return (
                            <tr key={item.id} className="hover:bg-slate-50">
                              <td className="py-2.5 px-4">
                                <input
                                  type="checkbox"
                                  checked={checkedQty > 0}
                                  onChange={(e) =>
                                    setSelectedItemQty((prev) => ({
                                      ...prev,
                                      [item.id]: e.target.checked ? unpaidQty : 0,
                                    }))
                                  }
                                  className="rounded border-slate-300 text-teal-700 cursor-pointer"
                                  aria-label={`Select ${item.product_name}`}
                                />
                              </td>
                              <td className="py-2.5 px-4">
                                <div className="font-semibold text-xs text-slate-900">
                                  {item.product_name}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {item.unit_label} · {formatMoney(item.unit_price, sym)} ·{' '}
                                  <span className="font-mono">{order.order_number}</span>
                                  {order.table_label ? ` (${order.table_label})` : ''} ·{' '}
                                  {formatDateTime(order.created_at)}
                                </div>
                              </td>
                              <td className="py-2.5 px-4 text-right text-xs font-mono tabular-nums text-slate-600">
                                {item.qty_sold} / {item.qty_paid || 0}
                              </td>
                              <td className="py-2.5 px-4 text-right text-xs font-mono tabular-nums font-semibold text-slate-900">
                                {unpaidQty}
                              </td>
                              <td className="py-2.5 px-4 text-right">
                                <input
                                  type="number"
                                  min="0"
                                  max={unpaidQty}
                                  step="1"
                                  value={checkedQty || ''}
                                  placeholder="0"
                                  onChange={(e) => {
                                    const v = Math.max(
                                      0,
                                      Math.min(unpaidQty, Number(e.target.value) || 0),
                                    );
                                    setSelectedItemQty((prev) => ({ ...prev, [item.id]: v }));
                                  }}
                                  className="w-16 px-2 py-1 text-xs text-right border border-slate-300 rounded font-mono tabular-nums"
                                />
                              </td>
                              <td className="py-2.5 px-4 text-right text-xs font-mono tabular-nums font-semibold text-red-700">
                                {formatMoney(itemBalance, sym)}
                              </td>
                              <td className="py-2.5 px-4 text-right space-x-2 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => openSingleItemPay(waiter, item, 1)}
                                  className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
                                >
                                  Pay 1
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReturnTarget(order);
                                    setReturnQtyMap({});
                                  }}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:underline cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  Return
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Full History of Orders Taken by This Waiter */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200">
                  <h4 className="text-sm font-semibold text-slate-900">
                    All Orders Taken by {waiter.name} ({allOrders.length})
                  </h4>
                </div>
                {allOrders.length === 0 ? (
                  <div className="p-6 text-sm text-slate-500">
                    No drink orders have been issued to {waiter.name} yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {allOrders.map((ord) => (
                      <div key={ord.id} className="p-4 sm:p-5 space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-mono font-bold text-slate-900">
                                {ord.order_number}
                              </span>
                              {ord.table_label && (
                                <span className="text-slate-600">· {ord.table_label}</span>
                              )}
                              <span className="text-slate-500">
                                · {formatDateTime(ord.created_at)}
                              </span>
                              <span
                                className={`font-semibold capitalize ${
                                  ord.balance_due > 0 ? 'text-amber-700' : 'text-emerald-700'
                                }`}
                              >
                                · {ord.status}
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                            <span className="text-slate-500">
                              Billed: <strong className="text-slate-900">{formatMoney(ord.total_amount, sym)}</strong>
                            </span>
                            <span className="text-slate-500">
                              Paid: <strong className="text-emerald-700">{formatMoney(ord.amount_collected, sym)}</strong>
                            </span>
                            <span className="text-slate-500">
                              Due:{' '}
                              <strong className={ord.balance_due > 0 ? 'text-red-700' : 'text-slate-700'}>
                                {formatMoney(ord.balance_due, sym)}
                              </strong>
                            </span>
                          </div>
                        </div>

                        <div className="bg-slate-50 border border-slate-200/80 rounded-lg divide-y divide-slate-200/70">
                          {(ord.items ?? []).map((it) => {
                            const unpaid = Math.max(0, it.qty_sold - (it.qty_paid || 0));
                            return (
                              <div
                                key={it.id}
                                className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                              >
                                <div className="font-medium text-slate-800">
                                  {it.product_name}{' '}
                                  <span className="text-slate-500 font-normal">
                                    ({it.unit_label} · {formatMoney(it.unit_price, sym)})
                                  </span>
                                </div>
                                <div className="flex items-center gap-3 font-mono tabular-nums text-slate-600">
                                  <span>Issued: {it.qty_issued}</span>
                                  {it.qty_returned > 0 && (
                                    <span className="text-amber-700">Ret: {it.qty_returned}</span>
                                  )}
                                  <span>Paid: {it.qty_paid || 0}</span>
                                  <span
                                    className={
                                      unpaid > 0
                                        ? 'font-bold text-red-700'
                                        : 'text-emerald-700 font-medium'
                                    }
                                  >
                                    {unpaid > 0 ? `Due: ${unpaid}` : 'Paid'}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })()
      )}

      {/* Waiter Payment Modal (Cash, M-Pesa, or Both) */}
      {payModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmPayment}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4"
          >
            <div>
              <h3 className="text-base font-bold text-slate-900">
                {payModal.mode === 'all'
                  ? `Pay All Pending Drinks · ${payModal.waiter.name}`
                  : `Pay Selected Drinks · ${payModal.waiter.name}`}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Total Payable:{' '}
                <span className="font-mono font-bold text-slate-900">
                  {formatMoney(payModal.totalDue, sym)}
                </span>
              </p>
            </div>

            {payModal.items.length > 0 && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1 max-h-36 overflow-y-auto text-xs">
                {payModal.items.map((it) => (
                  <div key={it.waiter_order_item_id} className="flex justify-between">
                    <span className="text-slate-700">{it.label}</span>
                    <span className="font-mono tabular-nums font-medium">
                      {formatMoney(it.amount, sym)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Payment Method
              </label>
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    ['cash', 'Cash'],
                    ['mpesa', 'M-Pesa'],
                    ['both', 'Cash + M-Pesa'],
                  ] as const
                ).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => handleMethodSwitch(m)}
                    className={`py-1.5 px-2 text-xs font-semibold rounded-md cursor-pointer ${
                      payMethodMode === m
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {(payMethodMode === 'cash' || payMethodMode === 'both') && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Cash Amount ({sym})
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={cashAmount}
                  onChange={(e) => setCashAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                />
              </div>
            )}

            {(payMethodMode === 'mpesa' || payMethodMode === 'both') && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    M-Pesa Amount ({sym})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={mpesaAmount}
                    onChange={(e) => setMpesaAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    M-Pesa Ref #
                  </label>
                  <input
                    type="text"
                    value={mpesaRef}
                    onChange={(e) => setMpesaRef(e.target.value)}
                    placeholder="e.g. UA49..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
              <input
                type="text"
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                placeholder="Optional note"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayModal(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white rounded-lg cursor-pointer"
              >
                {submitting ? 'Processing...' : 'Confirm Payment'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Return Unopened Drinks Modal */}
      {returnTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleReturnSubmit}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              Return Unopened Drinks · {returnTarget.order_number}
            </h3>
            <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-56 overflow-y-auto">
              {(returnTarget.items ?? []).map((it) => {
                const maxRet = Math.max(0, it.qty_issued - it.qty_returned - (it.qty_paid || 0));
                return (
                  <div key={it.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900">{it.product_name}</div>
                      <div className="text-slate-500">
                        Issued: {it.qty_issued} · Paid: {it.qty_paid || 0} · Returnable: {maxRet}
                      </div>
                    </div>
                    <input
                      type="number"
                      min="0"
                      max={maxRet}
                      step="1"
                      placeholder="0"
                      disabled={maxRet <= 0}
                      value={returnQtyMap[it.id] || ''}
                      onChange={(e) =>
                        setReturnQtyMap((prev) => ({ ...prev, [it.id]: e.target.value }))
                      }
                      className="w-20 px-2 py-1.5 border border-slate-300 rounded font-mono tabular-nums text-right"
                    />
                  </div>
                );
              })}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Return Note</label>
              <input
                type="text"
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                placeholder="e.g. Unopened bottle returned"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReturnTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold bg-amber-600 text-white rounded-lg cursor-pointer"
              >
                Confirm Return
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
