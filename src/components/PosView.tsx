import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  GlassWater,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShoppingCart,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { apiFetch, formatDateTime, formatMoney } from '../lib/api.ts';
import type {
  Category,
  PaymentMethod,
  Product,
  Sale,
  SystemSettings,
  Waiter,
  WaiterOrder,
} from '../types/pos.ts';
import ReceiptModal from './ReceiptModal.tsx';
import WaiterTabsPanel from './WaiterTabsPanel.tsx';

interface PosViewProps {
  settings: SystemSettings;
  isAdmin?: boolean;
  initialSubTab?: 'terminal' | 'waiter_tabs' | 'history';
}

interface CartItem {
  key: string;
  product: Product;
  unit_type: 'unit' | 'bottle' | 'shot';
  unit_label: string;
  unit_price: number;
  base_per_unit: number;
  quantity: number;
}

type PayMode = 'cash' | 'mpesa' | 'both';
type CartActionMode = 'sale' | 'waiter';

export default function PosView({
  settings,
  isAdmin = true,
  initialSubTab = 'terminal',
}: PosViewProps) {
  const [subTab, setSubTab] = useState<'terminal' | 'waiter_tabs' | 'history'>(initialSubTab);
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [waiters, setWaiters] = useState<Waiter[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [brokenImages, setBrokenImages] = useState<Record<number, boolean>>({});
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartActionMode, setCartActionMode] = useState<CartActionMode>('sale');
  const [mobilePage, setMobilePage] = useState(0);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1024 : false,
  );

  // Sale checkout state (Cash, M-Pesa, or Both; NO discount)
  const [payMode, setPayMode] = useState<PayMode>('cash');
  const [cashAmount, setCashAmount] = useState('');
  const [mpesaAmount, setMpesaAmount] = useState('');
  const [mpesaRef, setMpesaRef] = useState('');
  const [applyTax, setApplyTax] = useState<boolean>(settings.tax_enabled);
  const [notes, setNotes] = useState('');

  // Issue to waiter state
  const [selectedWaiterId, setSelectedWaiterId] = useState<string>('');
  const [tableLabel, setTableLabel] = useState('');

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [activeReceipt, setActiveReceipt] = useState<Sale | null>(null);

  // Refund & balance payment modals
  const [refundTarget, setRefundTarget] = useState<Sale | null>(null);
  const [refundQtyMap, setRefundQtyMap] = useState<Record<number, string>>({});
  const [refundMethod, setRefundMethod] = useState<'cash' | 'mpesa'>('cash');
  const [refundReason, setRefundReason] = useState('');
  const [restockItems, setRestockItems] = useState(true);

  const [payBalanceTarget, setPayBalanceTarget] = useState<Sale | null>(null);
  const [payBalanceMethod, setPayBalanceMethod] = useState<'cash' | 'mpesa'>('cash');
  const [payBalanceAmount, setPayBalanceAmount] = useState('');
  const [payBalanceRef, setPayBalanceRef] = useState('');

  const sym = settings.currency_symbol || 'KES';

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  async function loadPosData() {
    setLoading(true);
    try {
      const [pRes, cRes, wRes, sRes] = await Promise.all([
        apiFetch<{ products: Product[] }>('/api/products?includeInactive=false'),
        apiFetch<{ categories: Category[] }>('/api/categories'),
        apiFetch<{ waiters: Waiter[] }>('/api/waiters'),
        apiFetch<{ sales: Sale[] }>('/api/sales'),
      ]);
      setProducts(pRes.products);
      setCategories(cRes.categories.filter((c) => c.active));
      setWaiters(wRes.waiters.filter((w) => w.active));
      setSales(sRes.sales);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load POS data.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPosData();
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 1023px)');
    const sync = () => setIsMobile(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    setMobilePage(0);
  }, [search, selectedCategory]);

  useEffect(() => {
    if (cart.length === 0) {
      setMobileCartOpen(false);
    }
  }, [cart.length]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCategory !== 'all' && String(p.category_id || '') !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q);
    });
  }, [products, search, selectedCategory]);

  const MOBILE_PAGE_SIZE = 4;
  const mobileTotalPages = Math.max(1, Math.ceil(filteredProducts.length / MOBILE_PAGE_SIZE));
  const safeMobilePage = Math.min(mobilePage, mobileTotalPages - 1);
  const visibleProducts = useMemo(() => {
    if (!isMobile) return filteredProducts;
    const start = safeMobilePage * MOBILE_PAGE_SIZE;
    return filteredProducts.slice(start, start + MOBILE_PAGE_SIZE);
  }, [isMobile, filteredProducts, safeMobilePage]);

  const cartItemCount = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart],
  );

  const subtotal = useMemo(
    () =>
      Math.round(
        cart.reduce((sum, item) => sum + item.quantity * item.unit_price, 0) * 100,
      ) / 100,
    [cart],
  );
  const taxAmount = applyTax
    ? Math.round(((subtotal * settings.default_tax_rate) / 100) * 100) / 100
    : 0;
  const totalAmount = Math.round((subtotal + taxAmount) * 100) / 100;

  const totalPaymentsEntered = useMemo(() => {
    const c = payMode === 'cash' || payMode === 'both' ? Number(cashAmount) || 0 : 0;
    const m = payMode === 'mpesa' || payMode === 'both' ? Number(mpesaAmount) || 0 : 0;
    return Math.round((c + m) * 100) / 100;
  }, [payMode, cashAmount, mpesaAmount]);

  function addToCart(product: Product, unitType: 'unit' | 'bottle' | 'shot') {
    setError('');
    setSuccessMsg('');
    const basePerUnit =
      product.is_bottle && unitType === 'shot'
        ? product.shot_volume_ml
        : product.is_bottle
          ? product.bottle_volume_ml
          : 1;
    const unitLabel =
      product.is_bottle && unitType === 'shot'
        ? `Shot (${product.shot_volume_ml}ml)`
        : product.is_bottle
          ? `Bottle (${product.bottle_volume_ml}ml)`
          : product.unit_name;
    const unitPrice =
      product.is_bottle && unitType === 'shot'
        ? product.selling_price_shot
        : product.selling_price;

    const committedBase = cart
      .filter((c) => c.product.id === product.id)
      .reduce((sum, c) => sum + c.quantity * c.base_per_unit, 0);

    if (committedBase + basePerUnit > product.stock_quantity) {
      setError(`Insufficient stock for "${product.name}".`);
      return;
    }

    const key = `${product.id}:${unitType}`;
    setCart((prev) => {
      const existing = prev.find((c) => c.key === key);
      if (existing) {
        return prev.map((c) => (c.key === key ? { ...c, quantity: c.quantity + 1 } : c));
      }
      return [
        ...prev,
        {
          key,
          product,
          unit_type: unitType,
          unit_label: unitLabel,
          unit_price: unitPrice,
          base_per_unit: basePerUnit,
          quantity: 1,
        },
      ];
    });
  }

  function updateCartQty(key: string, delta: number) {
    setError('');
    setCart((prev) =>
      prev
        .map((c) => {
          if (c.key !== key) return c;
          const nextQty = c.quantity + delta;
          if (nextQty <= 0) return null;
          if (delta > 0) {
            const otherCommitted = prev
              .filter((o) => o.product.id === c.product.id && o.key !== key)
              .reduce((s, o) => s + o.quantity * o.base_per_unit, 0);
            if (otherCommitted + nextQty * c.base_per_unit > c.product.stock_quantity) {
              setError(`Insufficient stock for "${c.product.name}".`);
              return c;
            }
          }
          return { ...c, quantity: nextQty };
        })
        .filter((x): x is CartItem => x !== null),
    );
  }

  function fillExactPayment(mode: PayMode = payMode) {
    setPayMode(mode);
    if (mode === 'cash') {
      setCashAmount(totalAmount > 0 ? totalAmount.toFixed(2) : '');
      setMpesaAmount('');
    } else if (mode === 'mpesa') {
      setCashAmount('');
      setMpesaAmount(totalAmount > 0 ? totalAmount.toFixed(2) : '');
    } else {
      const half = Math.round((totalAmount / 2) * 100) / 100;
      const rest = Math.round((totalAmount - half) * 100) / 100;
      setCashAmount(totalAmount > 0 ? half.toFixed(2) : '');
      setMpesaAmount(totalAmount > 0 ? rest.toFixed(2) : '');
    }
  }

  async function handleCompleteSale() {
    if (cart.length === 0) {
      setError('Add drinks to the cart first.');
      return;
    }
    setError('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      const payments: Array<{ payment_method: PaymentMethod; amount: number; reference_code: string }> = [];
      const cAmt = Math.round((Number(cashAmount) || 0) * 100) / 100;
      const mAmt = Math.round((Number(mpesaAmount) || 0) * 100) / 100;

      if (payMode === 'cash' && cAmt > 0) {
        payments.push({ payment_method: 'cash', amount: cAmt, reference_code: '' });
      } else if (payMode === 'mpesa' && mAmt > 0) {
        payments.push({ payment_method: 'mpesa', amount: mAmt, reference_code: mpesaRef.trim() });
      } else if (payMode === 'both') {
        if (cAmt > 0) payments.push({ payment_method: 'cash', amount: cAmt, reference_code: '' });
        if (mAmt > 0) {
          payments.push({ payment_method: 'mpesa', amount: mAmt, reference_code: mpesaRef.trim() });
        }
      }

      const idempotencyKey = `pos-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      const res = await apiFetch<{ sale: Sale }>('/api/sales', {
        method: 'POST',
        body: JSON.stringify({
          waiter_id: null,
          idempotency_key: idempotencyKey,
          apply_tax: applyTax,
          notes,
          items: cart.map((c) => ({
            product_id: c.product.id,
            unit_type: c.unit_type,
            quantity: c.quantity,
          })),
          payments,
        }),
      });

      setCart([]);
      setCashAmount('');
      setMpesaAmount('');
      setMpesaRef('');
      setNotes('');
      setMobileCartOpen(false);
      setSubTab('terminal');
      setActiveReceipt(res.sale);
      setSuccessMsg(`Sale ${res.sale.receipt_number} completed.`);
      await loadPosData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleIssueToWaiter() {
    if (cart.length === 0) {
      setError('Add drinks to the cart before issuing to a waiter.');
      return;
    }
    if (!selectedWaiterId) {
      setError('Select the waiter taking these drinks.');
      return;
    }
    setError('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      const res = await apiFetch<{ order: WaiterOrder }>('/api/waiter-orders', {
        method: 'POST',
        body: JSON.stringify({
          waiter_id: Number(selectedWaiterId),
          table_label: tableLabel.trim(),
          notes: notes.trim(),
          items: cart.map((c) => ({
            product_id: c.product.id,
            unit_type: c.unit_type,
            quantity: c.quantity,
          })),
        }),
      });

      setCart([]);
      setSelectedWaiterId('');
      setTableLabel('');
      setNotes('');
      setMobileCartOpen(false);
      setSubTab('terminal');
      setSuccessMsg(
        `Issued ${res.order.order_number} to ${res.order.waiter_name} (${formatMoney(res.order.total_amount, sym)} awaiting payment).`,
      );
      await loadPosData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to issue drinks to waiter.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRefundSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!refundTarget) return;
    setError('');
    const items = Object.entries(refundQtyMap)
      .map(([id, qty]) => ({ sale_item_id: Number(id), quantity: Number(qty) || 0 }))
      .filter((x) => x.quantity > 0);

    if (items.length === 0) {
      setError('Enter a refund quantity for at least one item.');
      return;
    }

    try {
      await apiFetch(`/api/sales/${refundTarget.id}/refund`, {
        method: 'POST',
        body: JSON.stringify({
          refund_method: refundMethod,
          reason: refundReason,
          restock_items: restockItems,
          items,
        }),
      });
      setRefundTarget(null);
      setRefundReason('');
      setRefundQtyMap({});
      setSuccessMsg('Refund processed and ledger updated.');
      await loadPosData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Refund failed.');
    }
  }

  async function handleBalancePaymentSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!payBalanceTarget) return;
    setError('');
    try {
      await apiFetch(`/api/sales/${payBalanceTarget.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({
          payment_method: payBalanceMethod,
          amount: Number(payBalanceAmount) || 0,
          reference_code: payBalanceRef,
        }),
      });
      setPayBalanceTarget(null);
      setPayBalanceAmount('');
      setPayBalanceRef('');
      setSuccessMsg('Balance payment recorded.');
      await loadPosData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Balance payment failed.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">Point of Sale</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Single sales cart: complete Cash/M-Pesa sales or issue drinks to waiters awaiting payment
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setSubTab('terminal')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              subTab === 'terminal' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            POS Terminal
          </button>
          <button
            type="button"
            onClick={() => setSubTab('waiter_tabs')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              subTab === 'waiter_tabs' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Waiter Tabs
          </button>
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              subTab === 'history' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Sales History ({sales.length})
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-800">
          {successMsg}
        </div>
      )}

      {(() => {
        const salesCartBody = (
          <>
            <div className="pb-3 border-b border-slate-200 flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <ShoppingCart className="w-4 h-4 text-teal-700" />
                Sales Cart ({cartItemCount})
              </span>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCart([])}
                  className="text-xs text-red-600 hover:underline cursor-pointer"
                >
                  Clear Cart
                </button>
              )}
            </div>

            {cart.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                Select drinks from the catalog to build an order.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto pr-1">
                {cart.map((item) => (
                  <div key={item.key} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {item.product.name}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {item.unit_label} · {formatMoney(item.unit_price, sym)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.key, -1)}
                        className="p-1.5 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                        aria-label="Decrease quantity"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-7 text-center text-xs font-mono tabular-nums font-semibold">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.key, 1)}
                        className="p-1.5 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                        aria-label="Increase quantity"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setCart((p) => p.filter((c) => c.key !== item.key))}
                        className="p-1.5 text-red-500 hover:text-red-700 cursor-pointer"
                        aria-label="Remove item"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-3 border-t border-slate-200 space-y-2.5 text-xs">
              {settings.default_tax_rate > 0 && (
                <label className="flex items-center justify-between cursor-pointer select-none">
                  <span className="text-slate-600">
                    Apply Tax ({settings.default_tax_rate}%)
                  </span>
                  <input
                    type="checkbox"
                    checked={applyTax}
                    onChange={(e) => setApplyTax(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700"
                  />
                </label>
              )}

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span className="font-mono tabular-nums">{formatMoney(subtotal, sym)}</span>
                </div>
                {applyTax && (
                  <div className="flex justify-between text-slate-600">
                    <span>Tax ({settings.default_tax_rate}%)</span>
                    <span className="font-mono tabular-nums">{formatMoney(taxAmount, sym)}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-bold text-slate-900 pt-1 border-t border-slate-200">
                  <span>Total</span>
                  <span className="font-mono tabular-nums">{formatMoney(totalAmount, sym)}</span>
                </div>
              </div>
            </div>

            {/* Action Toggle: Complete Sale vs Issue Drink to Waiter */}
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setCartActionMode('sale')}
                className={`py-2.5 px-2.5 text-xs font-semibold rounded-md transition-colors cursor-pointer flex items-center justify-center gap-1.5 min-h-[40px] ${
                  cartActionMode === 'sale'
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Complete Sale
              </button>
              <button
                type="button"
                onClick={() => setCartActionMode('waiter')}
                className={`py-2.5 px-2.5 text-xs font-semibold rounded-md transition-colors cursor-pointer flex items-center justify-center gap-1.5 min-h-[40px] ${
                  cartActionMode === 'waiter'
                    ? 'bg-indigo-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <UserCheck className="w-3.5 h-3.5" />
                Issue to Waiter
              </button>
            </div>

            {cartActionMode === 'sale' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">Payment Method</span>
                  <button
                    type="button"
                    onClick={() => fillExactPayment(payMode)}
                    className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                  >
                    Fill Exact ({formatMoney(totalAmount, sym)})
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-lg">
                  {(
                    [
                      ['cash', 'Cash'],
                      ['mpesa', 'M-Pesa'],
                      ['both', 'Both'],
                    ] as const
                  ).map(([m, label]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => fillExactPayment(m)}
                      className={`py-2 px-2 text-xs font-semibold rounded-md cursor-pointer ${
                        payMode === m
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {(payMode === 'cash' || payMode === 'both') && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Cash Amount ({sym})
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="0.00"
                      value={cashAmount}
                      onChange={(e) => setCashAmount(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md font-mono tabular-nums"
                    />
                  </div>
                )}

                {(payMode === 'mpesa' || payMode === 'both') && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        M-Pesa ({sym})
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="0.00"
                        value={mpesaAmount}
                        onChange={(e) => setMpesaAmount(e.target.value)}
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        M-Pesa Ref #
                      </label>
                      <input
                        type="text"
                        placeholder="Optional"
                        value={mpesaRef}
                        onChange={(e) => setMpesaRef(e.target.value)}
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                      />
                    </div>
                  </div>
                )}

                <div className="flex justify-between text-xs text-slate-600">
                  <span>Paid: {formatMoney(totalPaymentsEntered, sym)}</span>
                  <span className="font-mono tabular-nums">
                    {totalPaymentsEntered < totalAmount
                      ? `Balance Due: ${formatMoney(totalAmount - totalPaymentsEntered, sym)}`
                      : 'Settled'}
                  </span>
                </div>

                <input
                  type="text"
                  placeholder="Sale notes (optional)"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />

                <button
                  type="button"
                  disabled={submitting || cart.length === 0}
                  onClick={handleCompleteSale}
                  className="w-full py-3 px-4 bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer min-h-[44px]"
                >
                  {submitting ? 'Processing Sale...' : 'Complete Sale & Print Receipt'}
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-500">
                  Select the waiter taking these drinks. Stock is deducted immediately and the waiter
                  can pay them back one by one or all at once on the Waiter Tabs screen.
                </p>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Select Waiter *
                  </label>
                  <select
                    value={selectedWaiterId}
                    onChange={(e) => setSelectedWaiterId(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">Choose waiter...</option>
                    {waiters.map((w) => (
                      <option key={w.id} value={String(w.id)}>
                        {w.name} ({w.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Table / Lounge Label (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Terrace Table 4"
                    value={tableLabel}
                    onChange={(e) => setTableLabel(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                  />
                </div>
                <input
                  type="text"
                  placeholder="Notes (optional)"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
                <button
                  type="button"
                  disabled={submitting || cart.length === 0 || !selectedWaiterId}
                  onClick={handleIssueToWaiter}
                  className="w-full py-3 px-4 bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer min-h-[44px]"
                >
                  {submitting ? 'Issuing Drinks...' : 'Issue Drinks to Waiter'}
                </button>
              </div>
            )}
          </>
        );

        return subTab === 'waiter_tabs' ? (
          <WaiterTabsPanel
            settings={settings}
            onDataChanged={loadPosData}
            onBackToPos={() => setSubTab('terminal')}
          />
        ) : subTab === 'terminal' ? (
          <>
            <div
              className={`grid grid-cols-1 lg:grid-cols-12 gap-5 items-start ${
                cart.length > 0 ? 'pb-24 lg:pb-0' : ''
              }`}
            >
              {/* Left: Product Catalog */}
              <div className="lg:col-span-7 xl:col-span-8 space-y-4">
                <div className="bg-white border border-slate-200 rounded-lg p-3.5 sm:p-4 space-y-3">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search drinks by name or SKU..."
                      className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>

                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    <button
                      type="button"
                      onClick={() => setSelectedCategory('all')}
                      className={`px-3.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        selectedCategory === 'all'
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      All Drinks
                    </button>
                    {categories.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSelectedCategory(String(c.id))}
                        className={`px-3.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          selectedCategory === String(c.id)
                            ? 'bg-teal-700 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                </div>

                {loading ? (
                  <div className="grid grid-cols-2 xl:grid-cols-3 gap-2.5 sm:gap-3">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <div
                        key={i}
                        className="h-52 bg-white border border-slate-200 rounded-lg animate-pulse"
                      />
                    ))}
                  </div>
                ) : filteredProducts.length === 0 ? (
                  <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
                    No active drinks match your search.
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-2 xl:grid-cols-3 gap-2.5 sm:gap-3">
                      {visibleProducts.map((p) => {
                        const outOfStock = p.stock_quantity <= 0;
                        const showImage = Boolean(p.image_url) && !brokenImages[p.id];
                        return (
                          <div
                            key={p.id}
                            className={`bg-white border rounded-lg overflow-hidden flex flex-col justify-between ${
                              outOfStock ? 'border-red-200 opacity-75' : 'border-slate-200'
                            }`}
                          >
                            <div>
                              <div className="aspect-[4/3] w-full bg-slate-100 border-b border-slate-100 overflow-hidden flex items-center justify-center">
                                {showImage ? (
                                  <img
                                    src={p.image_url}
                                    alt={p.name}
                                    referrerPolicy="no-referrer"
                                    onError={() =>
                                      setBrokenImages((prev) => ({ ...prev, [p.id]: true }))
                                    }
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <div className="flex flex-col items-center justify-center text-slate-400 gap-1">
                                    <GlassWater className="w-7 h-7 sm:w-8 sm:h-8" />
                                    <span className="text-[11px] font-medium">
                                      {p.category_name || 'Drink'}
                                    </span>
                                  </div>
                                )}
                              </div>

                              <div className="p-2.5 sm:p-3.5">
                                <div className="flex items-start justify-between gap-2">
                                  <h4 className="font-semibold text-xs sm:text-sm text-slate-900 leading-snug line-clamp-2">
                                    {p.name}
                                  </h4>
                                  <span className="hidden sm:inline font-mono text-[11px] text-slate-400 shrink-0">
                                    {p.sku}
                                  </span>
                                </div>
                                <div className="mt-1 text-[11px] sm:text-xs text-slate-500">
                                  {p.category_name || 'Uncategorized'}
                                  <span aria-hidden="true"> · </span>
                                  <span className="font-medium text-slate-700">
                                    {p.division_name || (p.division_id === 2 ? 'Admin 2' : 'Admin 1')}
                                  </span>
                                  <span aria-hidden="true"> · </span>
                                  <span
                                    className={`font-mono tabular-nums ${
                                      outOfStock ? 'text-red-700 font-semibold' : 'text-slate-600'
                                    }`}
                                  >
                                    {p.is_bottle
                                      ? `${p.available_bottles} btl / ${p.available_shots} shots`
                                      : `${p.stock_quantity} ${p.unit_name}`}
                                  </span>
                                </div>
                              </div>
                            </div>

                            <div className="px-2.5 pb-2.5 sm:px-3.5 sm:pb-3.5">
                              {p.is_bottle ? (
                                <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
                                  <button
                                    type="button"
                                    disabled={p.stock_quantity < p.bottle_volume_ml}
                                    onClick={() => addToCart(p, 'bottle')}
                                    className="px-1.5 sm:px-2.5 py-2 text-[11px] sm:text-xs font-semibold bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 text-white rounded-md transition-colors cursor-pointer min-h-[44px]"
                                  >
                                    <div>Bottle</div>
                                    <div className="font-mono tabular-nums text-[10px] sm:text-[11px] opacity-90">
                                      {formatMoney(p.selling_price, sym)}
                                    </div>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={
                                      p.shot_volume_ml <= 0 || p.stock_quantity < p.shot_volume_ml
                                    }
                                    onClick={() => addToCart(p, 'shot')}
                                    className="px-1.5 sm:px-2.5 py-2 text-[11px] sm:text-xs font-semibold bg-teal-700 hover:bg-teal-800 disabled:bg-slate-200 disabled:text-slate-400 text-white rounded-md transition-colors cursor-pointer min-h-[44px]"
                                  >
                                    <div>
                                      {p.shot_volume_ml >= 100
                                        ? `Glass (${p.shot_volume_ml}ml)`
                                        : `Shot (${p.shot_volume_ml}ml)`}
                                    </div>
                                    <div className="font-mono tabular-nums text-[10px] sm:text-[11px] opacity-90">
                                      {formatMoney(p.selling_price_shot, sym)}
                                    </div>
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={p.stock_quantity < 1}
                                  onClick={() => addToCart(p, 'unit')}
                                  className="w-full flex items-center justify-between gap-1 px-2.5 sm:px-3 py-2 text-[11px] sm:text-xs font-semibold bg-teal-700 hover:bg-teal-800 disabled:bg-slate-200 disabled:text-slate-400 text-white rounded-md transition-colors cursor-pointer min-h-[44px]"
                                >
                                  <span className="truncate">Add {p.unit_name}</span>
                                  <span className="font-mono tabular-nums shrink-0">
                                    {formatMoney(p.selling_price, sym)}
                                  </span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Mobile 4-drink Pagination Controls */}
                    {filteredProducts.length > MOBILE_PAGE_SIZE && (
                      <div className="lg:hidden bg-white border border-slate-200 rounded-lg p-2.5 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          disabled={safeMobilePage === 0}
                          onClick={() => setMobilePage((p) => Math.max(0, p - 1))}
                          className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 disabled:opacity-40 cursor-pointer min-h-[44px]"
                        >
                          <ChevronLeft className="w-4 h-4" />
                          Prev 4
                        </button>
                        <div className="text-xs text-slate-600 font-mono tabular-nums text-center">
                          {safeMobilePage * MOBILE_PAGE_SIZE + 1}–
                          {Math.min(
                            (safeMobilePage + 1) * MOBILE_PAGE_SIZE,
                            filteredProducts.length,
                          )}{' '}
                          of {filteredProducts.length}
                        </div>
                        <button
                          type="button"
                          disabled={safeMobilePage >= mobileTotalPages - 1}
                          onClick={() =>
                            setMobilePage((p) => Math.min(mobileTotalPages - 1, p + 1))
                          }
                          className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg text-slate-700 disabled:opacity-40 cursor-pointer min-h-[44px]"
                        >
                          Next 4
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Desktop Right: Single Sales Cart */}
              <div className="hidden lg:block lg:col-span-5 xl:col-span-4 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                {salesCartBody}
              </div>
            </div>

            {/* Mobile Ongoing Sale Popup Cart Bar */}
            {cart.length > 0 && !mobileCartOpen && !activeReceipt && (
              <div className="lg:hidden fixed bottom-3 left-3 right-3 z-40">
                <div className="bg-slate-900 text-white border border-slate-700 rounded-xl px-4 py-2.5 shadow-lg flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-teal-700 flex items-center justify-center shrink-0">
                      <ShoppingCart className="w-4 h-4 text-white" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-200 truncate">
                        {cartItemCount} {cartItemCount === 1 ? 'drink' : 'drinks'} selected
                      </div>
                      <div className="text-sm font-bold font-mono tabular-nums text-white">
                        {formatMoney(totalAmount, sym)}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMobileCartOpen(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold rounded-lg whitespace-nowrap shrink-0 cursor-pointer min-h-[44px]"
                  >
                    Sales Cart
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Mobile Sales Cart Drawer */}
            {mobileCartOpen && (
              <div className="lg:hidden fixed inset-0 z-50 bg-slate-900/60 flex flex-col justify-end">
                <div className="bg-white rounded-t-2xl border-t border-slate-200 max-h-[92vh] flex flex-col overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
                    <button
                      type="button"
                      onClick={() => setMobileCartOpen(false)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 px-3 py-2 rounded-lg bg-white border border-slate-200 cursor-pointer min-h-[40px]"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      Back to POS Drinks
                    </button>
                    <div className="text-right">
                      <div className="text-xs font-semibold text-slate-900">Proceed to Order</div>
                      <div className="text-xs font-mono tabular-nums text-teal-700 font-bold">
                        {formatMoney(totalAmount, sym)}
                      </div>
                    </div>
                  </div>
                  <div className="p-4 overflow-y-auto space-y-4">{salesCartBody}</div>
                </div>
              </div>
            )}
          </>
        ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left py-3 px-4 font-medium">Receipt</th>
                  <th className="text-left py-3 px-4 font-medium">Cashier / Waiter</th>
                  <th className="text-right py-3 px-4 font-medium">Total</th>
                  <th className="text-right py-3 px-4 font-medium">Paid</th>
                  <th className="text-right py-3 px-4 font-medium">Balance</th>
                  <th className="text-left py-3 px-4 font-medium">Status</th>
                  <th className="text-right py-3 px-4 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sales.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      No transactions recorded yet.
                    </td>
                  </tr>
                ) : (
                  sales.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <div className="font-mono text-xs font-semibold text-slate-900">
                          {s.receipt_number}
                        </div>
                        <div className="text-xs text-slate-500">{formatDateTime(s.created_at)}</div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {s.cashier_name}
                        {s.waiter_name ? ` · ${s.waiter_name}` : ''}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-medium">
                        {formatMoney(s.total_amount, sym)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {formatMoney(s.amount_paid, sym)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums ${
                          s.balance_due > 0 ? 'text-red-700 font-semibold' : 'text-slate-500'
                        }`}
                      >
                        {formatMoney(s.balance_due, sym)}
                      </td>
                      <td className="py-3 px-4 text-xs capitalize">
                        <span
                          className={
                            s.status === 'refunded'
                              ? 'text-red-700 font-medium'
                              : s.status === 'partially_refunded'
                                ? 'text-amber-700 font-medium'
                                : 'text-emerald-700 font-medium'
                          }
                        >
                          {s.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setActiveReceipt(s)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          Receipt
                        </button>
                        {s.balance_due > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setPayBalanceTarget(s);
                              setPayBalanceAmount(s.balance_due.toFixed(2));
                            }}
                            className="text-xs font-medium text-indigo-700 hover:underline cursor-pointer"
                          >
                            Collect Due
                          </button>
                        )}
                        {isAdmin && s.status !== 'refunded' && (
                          <button
                            type="button"
                            onClick={() => {
                              setRefundTarget(s);
                              setRefundQtyMap({});
                            }}
                            className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:underline cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Refund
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
        );
      })()}

      {activeReceipt && (
        <ReceiptModal
          sale={activeReceipt}
          settings={settings}
          onClose={() => setActiveReceipt(null)}
        />
      )}

      {/* Balance Payment Modal (Cash or M-Pesa) */}
      {payBalanceTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleBalancePaymentSubmit}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              Collect Balance · {payBalanceTarget.receipt_number}
            </h3>
            <p className="text-xs text-slate-500">
              Outstanding Balance: {formatMoney(payBalanceTarget.balance_due, sym)}
            </p>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Payment Method
                </label>
                <select
                  value={payBalanceMethod}
                  onChange={(e) => setPayBalanceMethod(e.target.value as 'cash' | 'mpesa')}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="cash">Cash</option>
                  <option value="mpesa">M-Pesa</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Amount</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={payBalanceAmount}
                  onChange={(e) => setPayBalanceAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reference</label>
                <input
                  type="text"
                  value={payBalanceRef}
                  onChange={(e) => setPayBalanceRef(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayBalanceTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-lg cursor-pointer"
              >
                Record Payment
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Refund Modal (Admin only, Cash/M-Pesa) */}
      {refundTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleRefundSubmit}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              Process Refund · {refundTarget.receipt_number}
            </h3>
            <p className="text-xs text-slate-500">
              Refunds create an immutable reversal entry without deleting the original sale.
            </p>
            <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-52 overflow-y-auto">
              {(refundTarget.items ?? []).map((it) => {
                const maxRem = it.quantity - it.refunded_qty;
                return (
                  <div key={it.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900">{it.product_name}</div>
                      <div className="text-slate-500">
                        {it.unit_label} · Sold: {it.quantity} · Refundable: {maxRem}
                      </div>
                    </div>
                    <input
                      type="number"
                      min="0"
                      max={maxRem}
                      step="1"
                      placeholder="0"
                      value={refundQtyMap[it.id] || ''}
                      onChange={(e) =>
                        setRefundQtyMap((prev) => ({ ...prev, [it.id]: e.target.value }))
                      }
                      className="w-20 px-2 py-1.5 border border-slate-300 rounded font-mono tabular-nums text-right"
                    />
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Refund Method
                </label>
                <select
                  value={refundMethod}
                  onChange={(e) => setRefundMethod(e.target.value as 'cash' | 'mpesa')}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="cash">Cash</option>
                  <option value="mpesa">M-Pesa</option>
                </select>
              </div>
              <div className="flex items-end pb-2">
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={restockItems}
                    onChange={(e) => setRestockItems(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Restock returned items
                </label>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Refund Reason (Required)
              </label>
              <input
                type="text"
                required
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="e.g. Damaged bottle or wrong order"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRefundTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-lg cursor-pointer"
              >
                Confirm Refund
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
