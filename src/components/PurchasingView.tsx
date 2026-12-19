import React, { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { apiFetch, formatDateTime, formatMoney } from '../lib/api.ts';
import type {
  BusinessDivision,
  PaymentMethod,
  Product,
  Purchase,
  Supplier,
  SystemSettings,
} from '../types/pos.ts';

interface PurchasingViewProps {
  settings: SystemSettings;
}

interface PurchaseLine {
  product_id: string;
  quantity_units: string;
  unit_cost: string;
}

export default function PurchasingView({ settings }: PurchasingViewProps) {
  const [tab, setTab] = useState<'history' | 'new' | 'suppliers'>('history');
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [divisions, setDivisions] = useState<BusinessDivision[]>([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // New Purchase Form
  const [divisionId, setDivisionId] = useState('1');
  const [supplierId, setSupplierId] = useState('');
  const [invoiceRef, setInvoiceRef] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('bank_transfer');
  const [amountPaid, setAmountPaid] = useState('0');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<PurchaseLine[]>([
    { product_id: '', quantity_units: '1', unit_cost: '0' },
  ]);

  // New Supplier Form
  const [supName, setSupName] = useState('');
  const [supContact, setSupContact] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supEmail, setSupEmail] = useState('');
  const [supAddress, setSupAddress] = useState('');

  // Pay Supplier Balance Modal
  const [payTarget, setPayTarget] = useState<Purchase | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('bank_transfer');
  const [payRef, setPayRef] = useState('');

  const sym = settings.currency_symbol || 'KES';

  async function loadAll() {
    try {
      const [puRes, sRes, pRes, dRes] = await Promise.all([
        apiFetch<{ purchases: Purchase[] }>('/api/purchases'),
        apiFetch<{ suppliers: Supplier[] }>('/api/suppliers'),
        apiFetch<{ products: Product[] }>('/api/products?includeInactive=false'),
        apiFetch<{ divisions: BusinessDivision[] }>('/api/divisions'),
      ]);
      setPurchases(puRes.purchases);
      setSuppliers(sRes.suppliers);
      setProducts(pRes.products);
      setDivisions(dRes.divisions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load purchasing data.');
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  const purchaseTotal =
    Math.round(
      lines.reduce(
        (sum, l) => sum + (Number(l.quantity_units) || 0) * (Number(l.unit_cost) || 0),
        0,
      ) * 100,
    ) / 100;

  async function handleCreatePurchase(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      const validLines = lines
        .filter((l) => l.product_id && Number(l.quantity_units) > 0)
        .map((l) => ({
          product_id: Number(l.product_id),
          quantity_units: Number(l.quantity_units),
          unit_cost: Number(l.unit_cost) || 0,
        }));
      if (validLines.length === 0) {
        setError('Add at least one product line.');
        return;
      }

      const res = await apiFetch<{ purchase: Purchase }>('/api/purchases', {
        method: 'POST',
        body: JSON.stringify({
          division_id: Number(divisionId) || 1,
          supplier_id: Number(supplierId),
          invoice_reference: invoiceRef,
          amount_paid: Number(amountPaid) || 0,
          payment_method: paymentMethod,
          notes,
          items: validLines,
        }),
      });
      setSuccess(`Purchase ${res.purchase.purchase_number} recorded and inventory updated.`);
      setInvoiceRef('');
      setAmountPaid('0');
      setNotes('');
      setLines([{ product_id: '', quantity_units: '1', unit_cost: '0' }]);
      setTab('history');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record purchase.');
    }
  }

  async function handleCreateSupplier(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await apiFetch('/api/suppliers', {
        method: 'POST',
        body: JSON.stringify({
          name: supName,
          contact_person: supContact,
          phone: supPhone,
          email: supEmail,
          address: supAddress,
        }),
      });
      setSupName('');
      setSupContact('');
      setSupPhone('');
      setSupEmail('');
      setSupAddress('');
      setSuccess('Supplier registered.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register supplier.');
    }
  }

  async function handlePaySupplier(e: React.FormEvent) {
    e.preventDefault();
    if (!payTarget) return;
    setError('');
    try {
      await apiFetch(`/api/purchases/${payTarget.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({
          amount: Number(payAmount),
          payment_method: payMethod,
          reference_code: payRef,
        }),
      });
      setPayTarget(null);
      setPayAmount('');
      setPayRef('');
      setSuccess('Supplier payment recorded.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Supplier payment failed.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            Purchasing & Suppliers
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Record stock purchases, track supplier payables, and manage drink distributors
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
              tab === 'history' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Purchase History
          </button>
          <button
            type="button"
            onClick={() => setTab('new')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
              tab === 'new' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Record Purchase
          </button>
          <button
            type="button"
            onClick={() => setTab('suppliers')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
              tab === 'suppliers' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Suppliers ({suppliers.length})
          </button>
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

      {tab === 'history' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between bg-white border border-slate-200 rounded-lg p-3.5">
            <div className="text-xs text-slate-600 font-medium">
              {purchases.length} recorded stock purchase(s)
            </div>
            <button
              type="button"
              onClick={() => setTab('new')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-teal-700 text-white rounded-lg cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New Purchase
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left py-3 px-4 font-medium">Purchase No.</th>
                    <th className="text-left py-3 px-4 font-medium">Business</th>
                    <th className="text-left py-3 px-4 font-medium">Supplier</th>
                    <th className="text-right py-3 px-4 font-medium">Total</th>
                    <th className="text-right py-3 px-4 font-medium">Paid</th>
                    <th className="text-right py-3 px-4 font-medium">Balance Due</th>
                    <th className="text-left py-3 px-4 font-medium">Status</th>
                    <th className="text-right py-3 px-4 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {purchases.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        No purchases recorded yet.
                      </td>
                    </tr>
                  ) : (
                    purchases.map((pu) => (
                      <tr key={pu.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <div className="font-mono text-xs font-semibold text-slate-900">
                            {pu.purchase_number}
                          </div>
                          <div className="text-xs text-slate-500">
                            {formatDateTime(pu.purchased_at)}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs font-semibold text-slate-800">
                          {pu.division_name || (pu.division_id === 2 ? 'Admin 2' : 'Admin 1')}
                        </td>
                        <td className="py-3 px-4 text-xs font-medium text-slate-900">
                          {pu.supplier_name}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-medium">
                          {formatMoney(pu.total_amount, sym)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {formatMoney(pu.amount_paid, sym)}
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono tabular-nums ${
                            pu.balance_due > 0 ? 'text-amber-700 font-semibold' : 'text-slate-500'
                          }`}
                        >
                          {formatMoney(pu.balance_due, sym)}
                        </td>
                        <td className="py-3 px-4 text-xs capitalize">{pu.payment_status}</td>
                        <td className="py-3 px-4 text-right">
                          {pu.balance_due > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setPayTarget(pu);
                                setPayAmount(pu.balance_due.toFixed(2));
                              }}
                              className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                            >
                              Pay Balance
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
      )}

      {tab === 'new' && (
        <form
          onSubmit={handleCreatePurchase}
          className="bg-white border border-slate-200 rounded-lg p-6 space-y-5"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Business / Owner *
              </label>
              <select
                value={divisionId}
                onChange={(e) => setDivisionId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {(divisions.length > 0
                  ? divisions
                  : [
                      { id: 1, name: 'Admin 1' },
                      { id: 2, name: 'Admin 2' },
                    ]
                ).map((d) => (
                  <option key={d.id} value={String(d.id)}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Supplier *</label>
              <select
                required
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Select supplier...</option>
                {suppliers
                  .filter((s) => s.active)
                  .map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Supplier Invoice Ref
              </label>
              <input
                type="text"
                value={invoiceRef}
                onChange={(e) => setInvoiceRef(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-700">Purchased Products</h4>
              <button
                type="button"
                onClick={() =>
                  setLines((prev) => [
                    ...prev,
                    { product_id: '', quantity_units: '1', unit_cost: '0' },
                  ])
                }
                className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
              >
                + Add Line
              </button>
            </div>

            {lines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  required
                  value={line.product_id}
                  onChange={(e) => {
                    const pid = e.target.value;
                    const prod = products.find((p) => String(p.id) === pid);
                    if (idx === 0 && prod?.division_id) {
                      setDivisionId(String(prod.division_id));
                    }
                    setLines((prev) =>
                      prev.map((l, i) =>
                        i === idx
                          ? {
                              ...l,
                              product_id: pid,
                              unit_cost: prod ? String(prod.buying_price) : l.unit_cost,
                            }
                          : l,
                      ),
                    );
                  }}
                  className="col-span-5 px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select product...</option>
                  {products.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.name} ({p.is_bottle ? 'Bottles' : p.unit_name})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  placeholder="Qty"
                  value={line.quantity_units}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((l, i) => (i === idx ? { ...l, quantity_units: e.target.value } : l)),
                    )
                  }
                  className="col-span-3 px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  placeholder="Unit Cost"
                  value={line.unit_cost}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((l, i) => (i === idx ? { ...l, unit_cost: e.target.value } : l)),
                    )
                  }
                  className="col-span-3 px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                />
                <div className="col-span-1 flex justify-end">
                  {idx > 0 && (
                    <button
                      type="button"
                      onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-red-500 hover:text-red-700 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-3 border-t border-slate-200">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Payment Method
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="bank_transfer">Bank Transfer</option>
                <option value="cash">Cash</option>
                <option value="mpesa">M-Pesa</option>
                <option value="card">Card</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Amount Paid Now ({sym})
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={amountPaid}
                onChange={(e) => setAmountPaid(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
              />
            </div>
            <div className="flex flex-col justify-end">
              <div className="text-xs text-slate-500">Purchase Total</div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
                {formatMoney(purchaseTotal, sym)}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              className="px-5 py-2.5 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-lg cursor-pointer"
            >
              Save Purchase & Update Stock
            </button>
          </div>
        </form>
      )}

      {tab === 'suppliers' && (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
          <form
            onSubmit={handleCreateSupplier}
            className="md:col-span-4 bg-white border border-slate-200 rounded-lg p-5 space-y-3 self-start"
          >
            <h3 className="text-sm font-semibold text-slate-900">Register Supplier</h3>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Supplier Name *
              </label>
              <input
                type="text"
                required
                value={supName}
                onChange={(e) => setSupName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Contact Person
              </label>
              <input
                type="text"
                value={supContact}
                onChange={(e) => setSupContact(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
              <input
                type="text"
                value={supPhone}
                onChange={(e) => setSupPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
              <input
                type="email"
                value={supEmail}
                onChange={(e) => setSupEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
              <input
                type="text"
                value={supAddress}
                onChange={(e) => setSupAddress(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2 px-4 bg-teal-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              Register Supplier
            </button>
          </form>

          <div className="md:col-span-8 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left py-3 px-4 font-medium">Supplier</th>
                  <th className="text-left py-3 px-4 font-medium">Contact</th>
                  <th className="text-left py-3 px-4 font-medium">Phone / Email</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {suppliers.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-slate-500">
                      No suppliers registered yet.
                    </td>
                  </tr>
                ) : (
                  suppliers.map((s) => (
                    <tr key={s.id}>
                      <td className="py-3 px-4 font-medium text-slate-900">{s.name}</td>
                      <td className="py-3 px-4 text-xs text-slate-600">{s.contact_person || '-'}</td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {s.phone || '-'} {s.email ? `· ${s.email}` : ''}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {payTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handlePaySupplier}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              Pay Supplier · {payTarget.purchase_number}
            </h3>
            <p className="text-xs text-slate-500">
              Supplier: {payTarget.supplier_name} · Balance Due:{' '}
              {formatMoney(payTarget.balance_due, sym)}
            </p>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Method</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="cash">Cash</option>
                  <option value="mpesa">M-Pesa</option>
                  <option value="card">Card</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Amount</label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reference</label>
                <input
                  type="text"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-lg cursor-pointer"
              >
                Confirm Payment
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
