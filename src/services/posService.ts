import { getStore } from '../db/index.ts';
import type { Administrator, PaymentMethod, Refund, Sale } from '../types/pos.ts';
import { assertNonNegative, assertPositive, round2, round4, toNum } from '../utils/money.ts';
import { generateReference } from '../utils/security.ts';

export interface CreateSaleItemInput {
  product_id: number;
  unit_type: 'unit' | 'bottle' | 'shot';
  quantity: number;
}

export interface CreateSalePaymentInput {
  payment_method: PaymentMethod;
  amount: number;
  reference_code?: string;
}

export interface CreateSaleInput {
  division_id?: number;
  waiter_id?: number | null;
  idempotency_key?: string | null;
  apply_tax?: boolean;
  notes?: string;
  items: CreateSaleItemInput[];
  payments: CreateSalePaymentInput[];
}

const VALID_POS_METHODS: PaymentMethod[] = ['cash', 'mpesa'];

export async function createSaleService(
  input: CreateSaleInput,
  admin: Administrator,
  ip: string,
): Promise<Sale> {
  const divisionId = input.division_id || 1;
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('At least one product item is required.');
  }

  const discountInput = 0;
  const idempotencyKey = input.idempotency_key?.trim() || null;

  return getStore().withTransaction(async (tx) => {
    if (idempotencyKey) {
      const existing = await tx.getSaleByIdempotencyKey(idempotencyKey);
      if (existing) {
        return existing;
      }
    }

    const division = await tx.getDivisionById(divisionId);
    if (!division) throw new Error('Business ledger division record not found.');

    if (input.waiter_id) {
      const waiter = await tx.getWaiterById(input.waiter_id);
      if (!waiter || !waiter.active) {
        throw new Error('Selected waiter is invalid or inactive.');
      }
    }

    const settings = await tx.getSettings();
    let subtotal = 0;

    const preparedItems: Array<{
      product_id: number;
      product_name: string;
      unit_type: 'unit' | 'bottle' | 'shot';
      unit_label: string;
      quantity: number;
      base_stock_deducted: number;
      unit_price: number;
      unit_cost: number;
      line_total: number;
      refunded_qty: number;
      new_stock_balance: number;
      stock_unit_label: string;
    }> = [];

    // Accumulate requested stock deductions in case the same product appears twice in one cart
    const stockRemainingMap = new Map<number, number>();

    for (const rawItem of input.items) {
      const qty = assertPositive(round4(toNum(rawItem.quantity)), 'Item quantity');
      const product = await tx.getProductById(rawItem.product_id, true);
      if (!product) throw new Error(`Product ID ${rawItem.product_id} not found.`);
      if (!product.active) throw new Error(`Product "${product.name}" is inactive.`);

      const currentAvailable = stockRemainingMap.has(product.id)
        ? stockRemainingMap.get(product.id)!
        : product.stock_quantity;

      let unitType: 'unit' | 'bottle' | 'shot' = rawItem.unit_type || 'unit';
      let unitLabel = product.unit_name;
      let basePerUnit = 1;
      let unitPrice = product.selling_price;
      let unitCost = product.buying_price;

      if (product.is_bottle) {
        if (unitType === 'shot') {
          if (product.shot_volume_ml <= 0) {
            throw new Error(`Shot volume is not configured for "${product.name}".`);
          }
          basePerUnit = product.shot_volume_ml;
          unitLabel = `Shot (${product.shot_volume_ml}ml)`;
          unitPrice = product.selling_price_shot;
          unitCost = round2(
            (product.buying_price / product.bottle_volume_ml) * product.shot_volume_ml,
          );
        } else {
          unitType = 'bottle';
          basePerUnit = product.bottle_volume_ml;
          unitLabel = `Bottle (${product.bottle_volume_ml}ml)`;
          unitPrice = product.selling_price;
          unitCost = product.buying_price;
        }
      } else {
        unitType = 'unit';
      }

      const baseDeducted = round4(qty * basePerUnit);
      if (currentAvailable < baseDeducted) {
        const unitDesc = product.is_bottle ? 'ml' : ` ${product.unit_name}`;
        throw new Error(
          `Insufficient stock for "${product.name}": ${currentAvailable}${unitDesc} available, ${baseDeducted}${unitDesc} required.`,
        );
      }

      const newBalance = round4(currentAvailable - baseDeducted);
      stockRemainingMap.set(product.id, newBalance);

      const lineTotal = round2(qty * unitPrice);
      subtotal = round2(subtotal + lineTotal);

      preparedItems.push({
        product_id: product.id,
        product_name: product.name,
        unit_type: unitType,
        unit_label: unitLabel,
        quantity: qty,
        base_stock_deducted: baseDeducted,
        unit_price: unitPrice,
        unit_cost: unitCost,
        line_total: lineTotal,
        refunded_qty: 0,
        new_stock_balance: newBalance,
        stock_unit_label: product.is_bottle ? 'ml' : product.unit_name,
      });
    }

    if (discountInput > subtotal) {
      throw new Error('Discount amount cannot exceed subtotal.');
    }

    const netBeforeTax = round2(subtotal - discountInput);
    const shouldApplyTax = input.apply_tax !== undefined ? Boolean(input.apply_tax) : settings.tax_enabled;
    const taxRate = shouldApplyTax ? settings.default_tax_rate : 0;
    const taxAmount = shouldApplyTax ? round2((netBeforeTax * taxRate) / 100) : 0;
    const totalAmount = round2(netBeforeTax + taxAmount);

    const validatedPayments: Array<{
      division_id: number;
      waiter_collection_id: number | null;
      payment_method: PaymentMethod;
      amount: number;
      reference_code: string;
      recorded_by: string;
    }> = [];

    let totalPaid = 0;
    for (const p of input.payments || []) {
      const amt = round2(toNum(p.amount));
      if (amt <= 0) continue;
      if (!VALID_POS_METHODS.includes(p.payment_method)) {
        throw new Error('POS payments only accept Cash or M-Pesa (or split Cash + M-Pesa).');
      }
      totalPaid = round2(totalPaid + amt);
      validatedPayments.push({
        division_id: division.id,
        waiter_collection_id: null,
        payment_method: p.payment_method,
        amount: amt,
        reference_code: (p.reference_code || '').trim(),
        recorded_by: admin.full_name,
      });
    }

    if (totalPaid > totalAmount) {
      throw new Error(
        `Total payment (${totalPaid.toFixed(2)}) exceeds sale total (${totalAmount.toFixed(2)}).`,
      );
    }

    const balanceDue = round2(totalAmount - totalPaid);
    const paymentStatus: Sale['payment_status'] =
      balanceDue === 0 ? 'paid' : totalPaid > 0 ? 'partial' : 'credit';

    const receiptNumber = generateReference(`INV-${division.code}`);

    // Deduct final stock balances
    for (const [productId, newBalance] of stockRemainingMap.entries()) {
      await tx.updateProductStock(productId, newBalance);
    }

    const sale = await tx.insertSale(
      {
        receipt_number: receiptNumber,
        idempotency_key: idempotencyKey,
        division_id: division.id,
        waiter_id: input.waiter_id ?? null,
        subtotal,
        discount_amount: discountInput,
        tax_rate: taxRate,
        tax_amount: taxAmount,
        total_amount: totalAmount,
        amount_paid: totalPaid,
        balance_due: balanceDue,
        payment_status: paymentStatus,
        status: 'completed',
        notes: (input.notes || '').trim(),
        cashier_name: admin.full_name,
        created_by: admin.id,
      },
      preparedItems.map((it) => ({
        product_id: it.product_id,
        product_name: it.product_name,
        unit_type: it.unit_type,
        unit_label: it.unit_label,
        quantity: it.quantity,
        base_stock_deducted: it.base_stock_deducted,
        unit_price: it.unit_price,
        unit_cost: it.unit_cost,
        line_total: it.line_total,
        refunded_qty: 0,
      })),
      validatedPayments,
    );

    // Log inventory movements
    for (const it of preparedItems) {
      await tx.insertInventoryMovement({
        product_id: it.product_id,
        division_id: division.id,
        movement_type: 'sale',
        quantity_delta: -it.base_stock_deducted,
        balance_after: it.new_stock_balance,
        unit_label: it.stock_unit_label,
        reference_type: 'sale',
        reference_id: sale.id,
        reason: `POS Sale ${sale.receipt_number} (${it.quantity} × ${it.unit_label})`,
        recorded_by: admin.full_name,
      });
    }

    // Record cash drawer movements if a cash session is open in this division
    const cashPaid = round2(
      validatedPayments
        .filter((p) => p.payment_method === 'cash')
        .reduce((acc, p) => acc + p.amount, 0),
    );
    if (cashPaid > 0) {
      const openSession = await tx.getOpenCashSession(division.id, true);
      if (openSession) {
        await tx.insertCashMovement({
          division_id: division.id,
          cash_session_id: openSession.id,
          movement_type: 'cash_sale',
          amount: cashPaid,
          description: `Cash Sale ${sale.receipt_number}`,
          reference_type: 'sale',
          reference_id: sale.id,
          recorded_by: admin.full_name,
        });
      }
    }

    await tx.insertAuditLog({
      administrator_id: admin.id,
      actor_name: admin.full_name,
      division_id: division.id,
      action: 'SALE_COMPLETED',
      entity_type: 'sale',
      entity_id: sale.id,
      details: {
        receipt_number: sale.receipt_number,
        total_amount: sale.total_amount,
        amount_paid: sale.amount_paid,
        balance_due: sale.balance_due,
        division: division.name,
      },
      ip_address: ip,
    });

    return sale;
  });
}

export async function recordSaleBalancePaymentService(
  saleId: number,
  payment: CreateSalePaymentInput,
  admin: Administrator,
  ip: string,
): Promise<Sale> {
  const amt = assertPositive(round2(toNum(payment.amount)), 'Payment amount');
  if (!VALID_POS_METHODS.includes(payment.payment_method)) {
    throw new Error('Only Cash or M-Pesa payments are accepted.');
  }

  return getStore().withTransaction(async (tx) => {
    const sale = await tx.getSaleById(saleId, true);
    if (!sale) throw new Error('Sale not found.');
    if (sale.balance_due <= 0) throw new Error('This sale has no outstanding balance.');
    if (amt > sale.balance_due) {
      throw new Error(`Payment exceeds outstanding balance (${sale.balance_due.toFixed(2)}).`);
    }

    await tx.insertPayment({
      division_id: sale.division_id,
      sale_id: sale.id,
      waiter_collection_id: null,
      payment_method: payment.payment_method,
      amount: amt,
      reference_code: (payment.reference_code || '').trim(),
      recorded_by: admin.full_name,
    });

    const newPaid = round2(sale.amount_paid + amt);
    const newDue = round2(sale.total_amount - newPaid);
    const paymentStatus: Sale['payment_status'] = newDue === 0 ? 'paid' : 'partial';

    await tx.updateSaleAdjustment(
      sale.id,
      sale.total_amount,
      newPaid,
      newDue,
      paymentStatus,
      sale.status,
    );

    if (payment.payment_method === 'cash') {
      const openSession = await tx.getOpenCashSession(sale.division_id, true);
      if (openSession) {
        await tx.insertCashMovement({
          division_id: sale.division_id,
          cash_session_id: openSession.id,
          movement_type: 'cash_sale',
          amount: amt,
          description: `Balance payment for ${sale.receipt_number}`,
          reference_type: 'sale',
          reference_id: sale.id,
          recorded_by: admin.full_name,
        });
      }
    }

    await tx.insertAuditLog({
      administrator_id: admin.id,
      actor_name: admin.full_name,
      division_id: sale.division_id,
      action: 'SALE_PAYMENT_RECORDED',
      entity_type: 'sale',
      entity_id: sale.id,
      details: { receipt_number: sale.receipt_number, amount: amt, method: payment.payment_method },
      ip_address: ip,
    });

    return (await tx.getSaleById(sale.id))!;
  });
}

export async function refundSaleService(
  saleId: number,
  input: {
    refund_method: PaymentMethod;
    reason: string;
    restock_items: boolean;
    items: Array<{ sale_item_id: number; quantity: number }>;
  },
  admin: Administrator,
  ip: string,
): Promise<Refund> {
  const reason = (input.reason || '').trim();
  if (!reason) throw new Error('Refund reason is required.');
  if (!VALID_POS_METHODS.includes(input.refund_method)) {
    throw new Error('Refund method must be Cash or M-Pesa.');
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('Select at least one item to refund.');
  }

  return getStore().withTransaction(async (tx) => {
    const sale = await tx.getSaleById(saleId, true);
    if (!sale) throw new Error('Original sale not found.');

    const saleItems = sale.items ?? [];
    const refundItemsPrepared: Array<{
      sale_item_id: number;
      product_id: number;
      quantity_refunded: number;
      base_stock_restored: number;
      refund_amount: number;
    }> = [];

    const itemUpdates: Array<{ saleItemId: number; refundedQty: number }> = [];
    let totalRefundAmount = 0;

    // Pro-rate tax/discount proportionally against line_total relative to subtotal
    const effectiveRatio = sale.subtotal > 0 ? sale.total_amount / sale.subtotal : 1;

    for (const reqItem of input.items) {
      const qtyToRefund = assertPositive(round4(toNum(reqItem.quantity)), 'Refund quantity');
      const saleItem = saleItems.find((si) => si.id === reqItem.sale_item_id);
      if (!saleItem) throw new Error(`Sale item ${reqItem.sale_item_id} not found.`);

      const remainingRefundable = round4(saleItem.quantity - saleItem.refunded_qty);
      if (qtyToRefund > remainingRefundable) {
        throw new Error(
          `Cannot refund ${qtyToRefund} of "${saleItem.product_name}". Only ${remainingRefundable} remaining.`,
        );
      }

      const refundAmount = round2((qtyToRefund * saleItem.unit_price) * effectiveRatio);
      totalRefundAmount = round2(totalRefundAmount + refundAmount);

      const basePerUnit = round4(saleItem.base_stock_deducted / saleItem.quantity);
      const baseStockRestored = input.restock_items ? round4(qtyToRefund * basePerUnit) : 0;

      if (input.restock_items && baseStockRestored > 0) {
        const prod = await tx.getProductById(saleItem.product_id, true);
        if (prod) {
          const newBalance = round4(prod.stock_quantity + baseStockRestored);
          await tx.updateProductStock(prod.id, newBalance);
          await tx.insertInventoryMovement({
            product_id: prod.id,
            division_id: sale.division_id,
            movement_type: 'refund',
            quantity_delta: baseStockRestored,
            balance_after: newBalance,
            unit_label: prod.is_bottle ? 'ml' : prod.unit_name,
            reference_type: 'refund',
            reference_id: sale.id,
            reason: `Refund on ${sale.receipt_number}: ${reason}`,
            recorded_by: admin.full_name,
          });
        }
      }

      refundItemsPrepared.push({
        sale_item_id: saleItem.id,
        product_id: saleItem.product_id,
        quantity_refunded: qtyToRefund,
        base_stock_restored: baseStockRestored,
        refund_amount: refundAmount,
      });

      itemUpdates.push({
        saleItemId: saleItem.id,
        refundedQty: round4(saleItem.refunded_qty + qtyToRefund),
      });
    }

    const totalPreviousRefunds = round2(
      (sale.refunds ?? []).reduce((sum, r) => sum + r.total_refund_amount, 0),
    );
    const maxRefundableMoney = round2(sale.amount_paid - totalPreviousRefunds);
    if (totalRefundAmount > maxRefundableMoney + 0.05) {
      totalRefundAmount = Math.max(0.01, maxRefundableMoney);
    }

    const allFullyRefunded = saleItems.every((si) => {
      const upd = itemUpdates.find((u) => u.saleItemId === si.id);
      const finalRefunded = upd ? upd.refundedQty : si.refunded_qty;
      return finalRefunded >= si.quantity;
    });

    const newStatus: Sale['status'] = allFullyRefunded ? 'refunded' : 'partially_refunded';
    await tx.updateSaleAfterRefund(sale.id, newStatus, itemUpdates);

    const refundNumber = generateReference('RFN');
    const refund = await tx.insertRefund(
      {
        refund_number: refundNumber,
        division_id: sale.division_id,
        sale_id: sale.id,
        total_refund_amount: totalRefundAmount,
        refund_method: input.refund_method,
        reason,
        restock_items: Boolean(input.restock_items),
        recorded_by: admin.full_name,
      },
      refundItemsPrepared,
    );

    if (input.refund_method === 'cash') {
      const openSession = await tx.getOpenCashSession(sale.division_id, true);
      if (openSession) {
        await tx.insertCashMovement({
          division_id: sale.division_id,
          cash_session_id: openSession.id,
          movement_type: 'refund',
          amount: totalRefundAmount,
          description: `Cash Refund ${refund.refund_number} for ${sale.receipt_number}`,
          reference_type: 'refund',
          reference_id: refund.id,
          recorded_by: admin.full_name,
        });
      }
    }

    await tx.insertAuditLog({
      administrator_id: admin.id,
      actor_name: admin.full_name,
      division_id: sale.division_id,
      action: 'SALE_REFUNDED',
      entity_type: 'refund',
      entity_id: refund.id,
      details: {
        refund_number: refund.refund_number,
        receipt_number: sale.receipt_number,
        total_refund_amount: totalRefundAmount,
        restock_items: input.restock_items,
        reason,
      },
      ip_address: ip,
    });

    return refund;
  });
}

export async function adjustSaleFinancialService(
  saleId: number,
  input: { adjustment_amount: number; reason: string },
  admin: Administrator,
  ip: string,
): Promise<Sale> {
  const reason = (input.reason || '').trim();
  if (!reason) throw new Error('Adjustment reason is required.');
  const adj = round2(toNum(input.adjustment_amount));
  if (adj === 0) throw new Error('Adjustment amount must be non-zero.');

  return getStore().withTransaction(async (tx) => {
    const sale = await tx.getSaleById(saleId, true);
    if (!sale) throw new Error('Sale not found.');

    const newTotal = round2(sale.total_amount + adj);
    if (newTotal < 0) throw new Error('Adjusted total cannot be negative.');

    const newDue = Math.max(0, round2(newTotal - sale.amount_paid));
    const paymentStatus: Sale['payment_status'] =
      newDue === 0 ? 'paid' : sale.amount_paid > 0 ? 'partial' : 'credit';

    await tx.updateSaleAdjustment(
      sale.id,
      newTotal,
      sale.amount_paid,
      newDue,
      paymentStatus,
      'adjusted',
    );

    await tx.insertFinancialAdjustment({
      division_id: sale.division_id,
      target_type: 'sale',
      target_id: sale.id,
      adjustment_amount: adj,
      reason,
      recorded_by: admin.full_name,
    });

    await tx.insertAuditLog({
      administrator_id: admin.id,
      actor_name: admin.full_name,
      division_id: sale.division_id,
      action: 'SALE_ADJUSTED',
      entity_type: 'sale',
      entity_id: sale.id,
      details: { receipt_number: sale.receipt_number, adjustment_amount: adj, reason },
      ip_address: ip,
    });

    return (await tx.getSaleById(sale.id))!;
  });
}
