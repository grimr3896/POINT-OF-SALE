import { getStore } from '../db/index.ts';
import type { Administrator, PaymentMethod, Purchase, SupplierPayment } from '../types/pos.ts';
import { assertNonNegative, assertPositive, round2, round4, toNum } from '../utils/money.ts';
import { generateReference } from '../utils/security.ts';

export interface CreatePurchaseInput {
  division_id?: number;
  supplier_id: number;
  invoice_reference?: string;
  amount_paid?: number;
  payment_method?: PaymentMethod;
  notes?: string;
  purchased_at?: string;
  items: Array<{
    product_id: number;
    quantity_units: number; // Bottles if is_bottle, else units
    unit_cost: number;
  }>;
}

export async function createPurchaseService(
  input: CreatePurchaseInput,
  admin: Administrator,
  ip: string,
): Promise<Purchase> {
  const divisionId = input.division_id || 1;
  if (!input.supplier_id) throw new Error('Supplier is required.');
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('At least one purchased item is required.');
  }

  const paymentMethod: PaymentMethod = input.payment_method || 'bank_transfer';

  return getStore().withTransaction(async (tx) => {
    const division = await tx.getDivisionById(divisionId);
    if (!division) throw new Error('Ledger division not found.');

    const supplier = await tx.getSupplierById(input.supplier_id);
    if (!supplier) throw new Error('Supplier not found.');

    let totalAmount = 0;
    const preparedItems: Array<{
      product_id: number;
      product_name: string;
      quantity_units: number;
      base_stock_added: number;
      unit_cost: number;
      line_total: number;
      new_stock: number;
      unit_label: string;
    }> = [];

    const runningStock = new Map<number, number>();

    for (const raw of input.items) {
      const qtyUnits = assertPositive(round4(toNum(raw.quantity_units)), 'Purchase quantity');
      const unitCost = assertNonNegative(round2(toNum(raw.unit_cost)), 'Unit cost');
      const product = await tx.getProductById(raw.product_id, true);
      if (!product) throw new Error(`Product ID ${raw.product_id} not found.`);

      const baseAdded = product.is_bottle
        ? round4(qtyUnits * product.bottle_volume_ml)
        : round4(qtyUnits);
      const lineTotal = round2(qtyUnits * unitCost);
      totalAmount = round2(totalAmount + lineTotal);

      const curStock = runningStock.has(product.id)
        ? runningStock.get(product.id)!
        : product.stock_quantity;
      const newStock = round4(curStock + baseAdded);
      runningStock.set(product.id, newStock);

      // Update latest buying price on product
      await tx.updateProduct(product.id, { buying_price: unitCost });

      preparedItems.push({
        product_id: product.id,
        product_name: product.name,
        quantity_units: qtyUnits,
        base_stock_added: baseAdded,
        unit_cost: unitCost,
        line_total: lineTotal,
        new_stock: newStock,
        unit_label: product.is_bottle ? 'ml' : product.unit_name,
      });
    }

    const amountPaid = assertNonNegative(round2(toNum(input.amount_paid, 0)), 'Amount paid');
    if (amountPaid > totalAmount) {
      throw new Error('Amount paid cannot exceed total purchase amount.');
    }

    const balanceDue = round2(totalAmount - amountPaid);
    const paymentStatus: Purchase['payment_status'] =
      balanceDue === 0 ? 'paid' : amountPaid > 0 ? 'partial' : 'unpaid';

    for (const [productId, newStock] of runningStock.entries()) {
      await tx.updateProductStock(productId, newStock);
    }

    const purchaseNumber = generateReference(`PUR-${division.code}`);
    const purchase = await tx.insertPurchase(
      {
        purchase_number: purchaseNumber,
        division_id: division.id,
        supplier_id: supplier.id,
        invoice_reference: (input.invoice_reference || '').trim(),
        total_amount: totalAmount,
        amount_paid: amountPaid,
        balance_due: balanceDue,
        payment_status: paymentStatus,
        payment_method: paymentMethod,
        notes: (input.notes || '').trim(),
        recorded_by: admin.full_name,
        purchased_at: input.purchased_at
          ? new Date(input.purchased_at).toISOString()
          : new Date().toISOString(),
      },
      preparedItems.map((it) => ({
        product_id: it.product_id,
        product_name: it.product_name,
        quantity_units: it.quantity_units,
        base_stock_added: it.base_stock_added,
        unit_cost: it.unit_cost,
        line_total: it.line_total,
      })),
    );

    if (amountPaid > 0) {
      await tx.insertSupplierPayment({
        purchase_id: purchase.id,
        division_id: division.id,
        supplier_id: supplier.id,
        amount: amountPaid,
        payment_method: paymentMethod,
        reference_code: (input.invoice_reference || purchaseNumber).trim(),
        notes: 'Initial payment on purchase',
        recorded_by: admin.full_name,
      });

      if (paymentMethod === 'cash') {
        const openSession = await tx.getOpenCashSession(division.id, true);
        if (openSession) {
          await tx.insertCashMovement({
            division_id: division.id,
            cash_session_id: openSession.id,
            movement_type: 'cash_expense',
            amount: amountPaid,
            description: `Cash Purchase ${purchase.purchase_number} (${supplier.name})`,
            reference_type: 'purchase',
            reference_id: purchase.id,
            recorded_by: admin.full_name,
          });
        }
      }
    }

    for (const it of preparedItems) {
      await tx.insertInventoryMovement({
        product_id: it.product_id,
        division_id: division.id,
        movement_type: 'purchase',
        quantity_delta: it.base_stock_added,
        balance_after: it.new_stock,
        unit_label: it.unit_label,
        reference_type: 'purchase',
        reference_id: purchase.id,
        reason: `Purchase ${purchase.purchase_number} from ${supplier.name} (${it.quantity_units} units)`,
        recorded_by: admin.full_name,
      });
    }

    await tx.insertAuditLog({
      administrator_id: admin.id,
      actor_name: admin.full_name,
      division_id: division.id,
      action: 'PURCHASE_RECORDED',
      entity_type: 'purchase',
      entity_id: purchase.id,
      details: {
        purchase_number: purchase.purchase_number,
        supplier: supplier.name,
        total_amount: totalAmount,
        balance_due: balanceDue,
      },
      ip_address: ip,
    });

    return purchase;
  });
}

export async function paySupplierBalanceService(
  purchaseId: number,
  input: {
    amount: number;
    payment_method: PaymentMethod;
    reference_code?: string;
    notes?: string;
  },
  admin: Administrator,
  ip: string,
): Promise<{ purchase: Purchase; payment: SupplierPayment }> {
  const amount = assertPositive(round2(toNum(input.amount)), 'Payment amount');

  return getStore().withTransaction(async (tx) => {
    const purchase = await tx.getPurchaseById(purchaseId, true);
    if (!purchase) throw new Error('Purchase not found.');
    if (purchase.balance_due <= 0) throw new Error('This purchase has no outstanding balance.');
    if (amount > purchase.balance_due) {
      throw new Error(`Payment exceeds outstanding balance (${purchase.balance_due.toFixed(2)}).`);
    }

    const newPaid = round2(purchase.amount_paid + amount);
    const newDue = round2(purchase.total_amount - newPaid);
    const status: Purchase['payment_status'] = newDue === 0 ? 'paid' : 'partial';

    const updated = await tx.updatePurchasePayment(purchase.id, newPaid, newDue, status);
    const payment = await tx.insertSupplierPayment({
      purchase_id: purchase.id,
      division_id: purchase.division_id,
      supplier_id: purchase.supplier_id,
      amount,
      payment_method: input.payment_method,
      reference_code: (input.reference_code || '').trim(),
      notes: (input.notes || '').trim(),
      recorded_by: admin.full_name,
    });

    if (input.payment_method === 'cash') {
      const openSession = await tx.getOpenCashSession(purchase.division_id, true);
      if (openSession) {
        await tx.insertCashMovement({
          division_id: purchase.division_id,
          cash_session_id: openSession.id,
          movement_type: 'cash_expense',
          amount,
          description: `Supplier Payment for ${purchase.purchase_number}`,
          reference_type: 'supplier_payment',
          reference_id: payment.id,
          recorded_by: admin.full_name,
        });
      }
    }

    await tx.insertAuditLog({
      administrator_id: admin.id,
      actor_name: admin.full_name,
      division_id: purchase.division_id,
      action: 'SUPPLIER_PAYMENT_RECORDED',
      entity_type: 'purchase',
      entity_id: purchase.id,
      details: { purchase_number: purchase.purchase_number, amount, method: input.payment_method },
      ip_address: ip,
    });

    return { purchase: updated, payment };
  });
}
