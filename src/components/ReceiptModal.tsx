import React from 'react';
import { Printer, X } from 'lucide-react';
import type { Sale, SystemSettings } from '../types/pos.ts';
import { formatDateTime, formatMoney } from '../lib/api.ts';

interface ReceiptModalProps {
  sale: Sale;
  settings: SystemSettings;
  onClose: () => void;
}

export default function ReceiptModal({ sale, settings, onClose }: ReceiptModalProps) {
  const sym = settings.currency_symbol || 'KES';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden print-container">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 no-print">
          <h3 className="text-sm font-semibold text-slate-900">
            Receipt · {sale.receipt_number}
          </h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-teal-700 hover:bg-teal-800 text-white rounded-md cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Receipt
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md cursor-pointer"
              aria-label="Close receipt"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 text-slate-900 font-mono text-xs leading-relaxed">
          <div className="text-center border-b border-dashed border-slate-300 pb-4 mb-4">
            <div className="text-base font-bold tracking-tight">{settings.business_name}</div>
            {settings.business_address && (
              <div className="text-slate-600">{settings.business_address}</div>
            )}
            {settings.business_phone && (
              <div className="text-slate-600">Tel: {settings.business_phone}</div>
            )}
          </div>

          <div className="space-y-1 border-b border-dashed border-slate-300 pb-3 mb-3">
            <div className="flex justify-between">
              <span className="text-slate-500">Receipt No:</span>
              <span className="font-semibold tabular-nums">{sale.receipt_number}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Date:</span>
              <span className="tabular-nums">{formatDateTime(sale.created_at)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Cashier:</span>
              <span>{sale.cashier_name}</span>
            </div>
            {sale.waiter_name && (
              <div className="flex justify-between">
                <span className="text-slate-500">Waiter:</span>
                <span>{sale.waiter_name}</span>
              </div>
            )}
          </div>

          <table className="w-full mb-3 border-b border-dashed border-slate-300">
            <thead>
              <tr className="text-left text-slate-500 border-b border-slate-200">
                <th className="py-1.5 font-medium">Item</th>
                <th className="py-1.5 text-right font-medium">Qty</th>
                <th className="py-1.5 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {(sale.items ?? []).map((item) => (
                <tr key={item.id} className="border-b border-slate-100 last:border-none">
                  <td className="py-1.5 pr-2">
                    <div className="font-medium">{item.product_name}</div>
                    <div className="text-[11px] text-slate-500">
                      {item.unit_label} · {formatMoney(item.unit_price, sym)}
                    </div>
                  </td>
                  <td className="py-1.5 text-right tabular-nums align-top">{item.quantity}</td>
                  <td className="py-1.5 text-right tabular-nums align-top font-medium">
                    {formatMoney(item.line_total, sym)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="space-y-1 border-b border-dashed border-slate-300 pb-3 mb-3">
            <div className="flex justify-between">
              <span className="text-slate-600">Subtotal</span>
              <span className="tabular-nums">{formatMoney(sale.subtotal, sym)}</span>
            </div>
            {sale.tax_amount > 0 && (
              <div className="flex justify-between">
                <span className="text-slate-600">Tax ({sale.tax_rate}%)</span>
                <span className="tabular-nums">{formatMoney(sale.tax_amount, sym)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm font-bold pt-1 border-t border-slate-200">
              <span>TOTAL</span>
              <span className="tabular-nums">{formatMoney(sale.total_amount, sym)}</span>
            </div>
          </div>

          <div className="space-y-1 border-b border-dashed border-slate-300 pb-3 mb-4">
            <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1">
              Payments Recorded
            </div>
            {(sale.payments ?? []).length === 0 ? (
              <div className="text-slate-500">Unpaid</div>
            ) : (
              (sale.payments ?? []).map((p) => (
                <div key={p.id} className="flex justify-between">
                  <span className="uppercase">
                    {p.payment_method === 'mpesa' ? 'M-PESA' : p.payment_method.replace('_', ' ')}
                    {p.reference_code ? ` (${p.reference_code})` : ''}
                  </span>
                  <span className="tabular-nums">{formatMoney(p.amount, sym)}</span>
                </div>
              ))
            )}
            <div className="flex justify-between pt-1 font-semibold">
              <span>Amount Paid</span>
              <span className="tabular-nums">{formatMoney(sale.amount_paid, sym)}</span>
            </div>
            {sale.balance_due > 0 && (
              <div className="flex justify-between text-red-700 font-semibold">
                <span>Balance Due</span>
                <span className="tabular-nums">{formatMoney(sale.balance_due, sym)}</span>
              </div>
            )}
          </div>

          <div className="text-center text-[11px] text-slate-500">{settings.receipt_footer}</div>
        </div>
      </div>
    </div>
  );
}
