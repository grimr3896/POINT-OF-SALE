import { getStore } from '../db/index.ts';
import type { Administrator, PaymentMethod, WaiterCollection, WaiterOrder } from '../types/pos.ts';
import { assertPositive, round2, round4, toNum } from '../utils/money.ts';
import { generateReference } from '../utils/security.ts';

export interface IssueWaiterOrderInput {
  division_id?: number;
  waiter_id: number;
  table_label?: string;
  notes?: string;
  items: Array<{
    product_id: number;
    unit_type: 'unit' | 'bottle' | 'shot';
    quantity: number;
  }>;
}

export interface WaiterPaymentLineInput {
  payment_method: PaymentMethod;
  amount: number;
  reference_code?: string;
}

const VALID_WAITER_METHODS: PaymentMethod[] = ['cash', 'mpesa'];

function normalizePayments(
  payments: WaiterPaymentLineInput[],
): Array<{ payment_method: PaymentMethod; amount: number; reference_code: string }> {
  const clean: Array<{ payment_method: PaymentMethod; amount: number; reference_code: string }> = [];
  for (const p of payments || []) {
    const amt = round2(toNum(p.amount));
    if (amt <= 0) continue;
    if (!VALID_WAITER_METHODS.includes(p.payment_method)) {
      throw new Error('Waiter payments only accept Cash or M-Pesa (or both).');
    }
    clean.push({
      payment_method: p.payment_method,
      amount: amt,
      reference_code: (p.reference_code || '').trim(),
    });
  }
  if (clean.length === 0) {
    throw new Error('Enter a valid Cash or M-Pesa payment amount.');
  }
  return clean;
}

export async function issueWaiterOrderService(
  input: IssueWaiterOrderInput,
  admin: Administrator,
  ip: string,
): Promise<WaiterOrder> {
  const divisionId = input.division_id || 1;
  if (!input.waiter_id) throw new Error('Waiter is required.');
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('At least one product item is required.');
  }

  return getStore().withTransaction(async (tx) => {
    const division = await tx.getDivisionById(divisionId);
    if (!division) throw new Error('Business division record not found.');

    const waiter = await tx.getWaiterById(input.waiter_id);
    if (!waiter || !waiter.active) throw new Error('Waiter not found or inactive.');

    let totalAmount = 0;
    const stockRemaining = new Map<number, number>();
    const preparedItems: Array<{
      product_id: number;
      product_name: string;
      unit_type: 'unit' | 'bottle' | 'shot';
      unit_label: string;
      qty_issued: number;
      qty_returned: number;
      qty_sold: number;
      qty_paid: number;
      base_stock_per_unit: number;
      unit_price: number;
      unit_cost: number;
      line_total: number;
      new_stock: number;
      stock_unit_label: string;
      base_deducted: number;
    }> = [];

    for (const raw of input.items) {
      const qty = assertPositive(round4(toNum(raw.quantity)), 'Issued quantity');
      const product = await tx.getProductById(raw.product_id, true);
      if (!product || !product.active) throw new Error(`Product ID ${raw.product_id} is unavailable.`);

      const available = stockRemaining.has(product.id)
        ? stockRemaining.get(product.id)!
        : product.stock_quantity;

      let unitType: 'unit' | 'bottle' | 'shot' = raw.unit_type || 'unit';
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
      if (available < baseDeducted) {
        throw new Error(
          `Insufficient stock for "${product.name}": ${available} available, ${baseDeducted} required.`,
        );
      }

      const newStock = round4(available - baseDeducted);
      stockRemaining.set(product.id, newStock);

      const lineTotal = round2(qty * unitPrice);
      totalAmount = round2(totalAmount + lineTotal);

      preparedItems.push({
        product_id: product.id,
        product_name: product.name,
        unit_type: unitType,
        unit_label: unitLabel,
        qty_issued: qty,
        qty_returned: 0,
        qty_sold: qty,
        qty_paid: 0,
        base_stock_per_unit: basePerUnit,
        unit_price: unitPrice,
        unit_cost: unitCost,
        line_total: lineTotal,
        new_stock: newStock,
        stock_unit_label: product.is_bottle ? 'ml' : product.unit_name,
        base_deducted: baseDeducted,
      });
    }

    for (const [productId, newStock] of stockRemaining.entries()) {
      await tx.updateProductStock(productId, newStock);
    }

    const orderNumber = generateReference('WTR');
    const order = await tx.insertWaiterOrder(
      {
        order_number: orderNumber,
        division_id: division.id,
        waiter_id: waiter.id,
        table_label: (input.table_label || '').trim(),
        total_amount: totalAmount,
        amount_collected: 0,
        balance_due: totalAmount,
        status: 'open',
        notes: (input.notes || '').trim(),
        recorded_by: admin.full_name,
      },
      preparedItems.map((it) => ({
        product_id: it.product_id,
        product_name: it.product_name,
        unit_type: it.unit_type,
        unit_label: it.unit_label,
        qty_issued: it.qty_issued,
        qty_returned: 0,
        qty_sold: it.qty_sold,
        qty_paid: 0,
        base_stock_per_unit: it.base_stock_per_unit,
        unit_price: it.unit_price,
        unit_cost: it.unit_cost,
        line_total: it.line_total,
      })),
    );

    for (const it of preparedItems) {
      await tx.insertInventoryMovement({
        product_id: it.product_id,
        division_id: division.id,
        movement_type: 'waiter_issue',
        quantity_delta: -it.base_deducted,
        balance_after: it.new_stock,
        unit_label: it.stock_unit_label,
        reference_type: 'waiter_order',
        reference_id: order.id,
        reason: `Issued to waiter ${waiter.name} (${order.order_number})`,
        recorded_by: admin.full_name,
      });
    }

    await tx.insertAuditLog({
      administrator_id: admin.id,
      actor_name: admin.full_name,
      division_id: division.id,
      action: 'WAITER_ORDER_ISSUED',
      entity_type: 'waiter_order',
      entity_id: order.id,
      details: { order_number: order.order_number, waiter: waiter.name, total_amount: totalAmount },
      ip_address: ip,
    });

    return order;
  });
}

export async function returnWaiterOrderItemsService(
  orderId: number,
  input: {
    returns: Array<{ waiter_order_item_id: number; quantity_returned: number }>;
    reason?: string;
  },
  admin: Administrator,
  ip: string,
): Promise<WaiterOrder> {
  if (!Array.isArray(input.returns) || input.returns.length === 0) {
    throw new Error('Specify at least one returned item quantity.');
  }

  return getStore().withTransaction(async (tx) => {
    const order = await tx.getWaiterOrderById(orderId, true);
    if (!order) throw new Error('Waiter order not found.');

    const items = order.items ?? [];
    for (const ret of input.returns) {
      const qtyRetAdd = assertPositive(round4(toNum(ret.quantity_returned)), 'Returned quantity');
      const item = items.find((i) => i.id === ret.waiter_order_item_id);
      if (!item) throw new Error(`Waiter order item ${ret.waiter_order_item_id} not found.`);

      const maxReturnable = round4(item.qty_issued - item.qty_returned - (item.qty_paid || 0));
      if (qtyRetAdd > maxReturnable) {
        throw new Error(
          `Cannot return ${qtyRetAdd} of "${item.product_name}". Maximum returnable unpaid quantity is ${maxReturnable}.`,
        );
      }

      const newReturned = round4(item.qty_returned + qtyRetAdd);
      const newSold = round4(item.qty_issued - newReturned);
      const newLineTotal = round2(newSold * item.unit_price);

      await tx.updateWaiterOrderItemReturn(item.id, newReturned, newSold, newLineTotal);
      item.qty_returned = newReturned;
      item.qty_sold = newSold;
      item.line_total = newLineTotal;

      const prod = await tx.getProductById(item.product_id, true);
      if (prod) {
        const baseRestored = round4(qtyRetAdd * item.base_stock_per_unit);
        const newStock = round4(prod.stock_quantity + baseRestored);
        await tx.updateProductStock(prod.id, newStock);
        await tx.insertInventoryMovement({
          product_id: prod.id,
          division_id: order.division_id,
          movement_type: 'waiter_return',
          quantity_delta: baseRestored,
          balance_after: newStock,
          unit_label: prod.is_bottle ? 'ml' : prod.unit_name,
          reference_type: 'waiter_order',
          reference_id: order.id,
          reason: `Returned from waiter ${order.waiter_name} (${order.order_number})${input.reason ? `: ${input.reason}` : ''}`,
          recorded_by: admin.full_name,
        });
      }
    }

    const newTotal = round2(items.reduce((sum, i) => sum + i.line_total, 0));
    const newBalance = Math.max(0, round2(newTotal - order.amount_collected));
    let newStatus: WaiterOrder['status'] = order.status;
    if (newTotal === 0) {
      newStatus = 'returned';
    } else if (newBalance === 0) {
      newStatus = 'settled';
    } else if (order.amount_collected > 0) {
      newStatus = 'partial';
    } else {
      newStatus = 'open';
    }

    await tx.updateWaiterOrderTotals(
      order.id,
      newTotal,
      order.amount_collected,
      newBalance,
      newStatus,
    );

    await tx.insertAuditLog({
      administrator_id: admin.id,
      actor_name: admin.full_name,
      division_id: order.division_id,
      action: 'WAITER_STOCK_RETURNED',
      entity_type: 'waiter_order',
      entity_id: order.id,
      details: { order_number: order.order_number, newTotal, newBalance },
      ip_address: ip,
    });

    return (await tx.getWaiterOrderById(order.id))!;
  });
}

export async function collectWaiterPaymentService(
  orderId: number,
  input: {
    amount?: number;
    payment_method?: PaymentMethod;
    reference_code?: string;
    payments?: WaiterPaymentLineInput[];
    notes?: string;
  },
  admin: Administrator,
  ip: string,
): Promise<{ order: WaiterOrder; collection: WaiterCollection }> {
  const normalized =
    input.payments && input.payments.length > 0
      ? normalizePayments(input.payments)
      : normalizePayments([
          {
            payment_method: input.payment_method || 'cash',
            amount: toNum(input.amount),
            reference_code: input.reference_code,
          },
        ]);

  const totalAmount = round2(normalized.reduce((sum, p) => sum + p.amount, 0));

  return getStore().withTransaction(async (tx) => {
    const order = await tx.getWaiterOrderById(orderId, true);
    if (!order) throw new Error('Waiter order not found.');
    if (order.balance_due <= 0) {
      throw new Error('This waiter order has no outstanding balance.');
    }
    if (totalAmount > order.balance_due + 0.01) {
      throw new Error(
        `Collected amount (${totalAmount.toFixed(2)}) exceeds waiter order balance (${order.balance_due.toFixed(2)}).`,
      );
    }

    const cappedTotal = Math.min(totalAmount, order.balance_due);
    let firstCollection: WaiterCollection | null = null;
    const openSession = await tx.getOpenCashSession(order.division_id, true);

    for (const p of normalized) {
      const col = await tx.insertWaiterCollection({
        division_id: order.division_id,
        waiter_id: order.waiter_id,
        waiter_order_id: order.id,
        amount: p.amount,
        payment_method: p.payment_method,
        reference_code: p.reference_code,
        notes: (input.notes || '').trim(),
        recorded_by: admin.full_name,
      });
      if (!firstCollection) firstCollection = col;

      await tx.insertPayment({
        division_id: order.division_id,
        sale_id: null,
        waiter_collection_id: col.id,
        payment_method: p.payment_method,
        amount: p.amount,
        reference_code: p.reference_code,
        recorded_by: admin.full_name,
      });

      if (p.payment_method === 'cash' && openSession) {
        await tx.insertCashMovement({
          division_id: order.division_id,
          cash_session_id: openSession.id,
          movement_type: 'waiter_cash',
          amount: p.amount,
          description: `Waiter Cash Collection (${order.waiter_name} · ${order.order_number})`,
          reference_type: 'waiter_collection',
          reference_id: col.id,
          recorded_by: admin.full_name,
        });
      }
    }

    const newCollected = round2(order.amount_collected + cappedTotal);
    const newBalance = Math.max(0, round2(order.total_amount - newCollected));
    const newStatus: WaiterOrder['status'] = newBalance === 0 ? 'settled' : 'partial';

    if (newBalance === 0) {
      for (const it of order.items ?? []) {
        if ((it.qty_paid || 0) < it.qty_sold) {
          await tx.updateWaiterOrderItemPaid(it.id, it.qty_sold);
        }
      }
    }

    await tx.updateWaiterOrderTotals(
      order.id,
      order.total_amount,
      newCollected,
      newBalance,
      newStatus,
    );

    await tx.insertAuditLog({
      administrator_id: admin.id,
      actor_name: admin.full_name,
      division_id: order.division_id,
      action: 'WAITER_PAYMENT_COLLECTED',
      entity_type: 'waiter_order',
      entity_id: order.id,
      details: {
        order_number: order.order_number,
        waiter: order.waiter_name,
        amount: cappedTotal,
        payments: normalized,
      },
      ip_address: ip,
    });

    return { order: (await tx.getWaiterOrderById(order.id))!, collection: firstCollection! };
  });
}

/**
 * Pays back specific drinks on a waiter's pending tabs one by one (or selected item quantities).
 */
export async function payWaiterItemsService(
  input: {
    waiter_id: number;
    items: Array<{ waiter_order_item_id: number; quantity: number }>;
    payments: WaiterPaymentLineInput[];
    notes?: string;
  },
  admin: Administrator,
  ip: string,
): Promise<{ total_paid: number; orders: WaiterOrder[] }> {
  if (!input.waiter_id) throw new Error('Waiter is required.');
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('Select at least one drink item to pay.');
  }

  const normalized = normalizePayments(input.payments);
  const paymentTotal = round2(normalized.reduce((s, p) => s + p.amount, 0));

  return getStore().withTransaction(async (tx) => {
    const waiter = await tx.getWaiterById(input.waiter_id);
    if (!waiter) throw new Error('Waiter not found.');

    const waiterOrders = await tx.listWaiterOrders({ waiterId: input.waiter_id });
    const itemLookup = new Map<
      number,
      { order: WaiterOrder; item: NonNullable<WaiterOrder['items']>[number] }
    >();
    for (const o of waiterOrders) {
      for (const it of o.items ?? []) {
        itemLookup.set(it.id, { order: o, item: it });
      }
    }

    const orderPaymentMap = new Map<number, { order: WaiterOrder; amount: number; items: Array<{ name: string; qty: number }> }>();
    let expectedTotal = 0;

    for (const reqItem of input.items) {
      const qtyPay = assertPositive(round4(toNum(reqItem.quantity)), 'Payment quantity');
      const found = itemLookup.get(reqItem.waiter_order_item_id);
      if (!found) {
        throw new Error(`Waiter drink item #${reqItem.waiter_order_item_id} not found for this waiter.`);
      }
      const { order, item } = found;
      const unpaidQty = round4(item.qty_sold - (item.qty_paid || 0));
      if (qtyPay > unpaidQty) {
        throw new Error(
          `Cannot pay ${qtyPay} of "${item.product_name}". Unpaid quantity is ${unpaidQty}.`,
        );
      }
      const lineAmount = round2(qtyPay * item.unit_price);
      expectedTotal = round2(expectedTotal + lineAmount);

      const newQtyPaid = round4((item.qty_paid || 0) + qtyPay);
      await tx.updateWaiterOrderItemPaid(item.id, newQtyPaid);
      item.qty_paid = newQtyPaid;

      const entry = orderPaymentMap.get(order.id) ?? { order, amount: 0, items: [] };
      entry.amount = round2(entry.amount + lineAmount);
      entry.items.push({ name: item.product_name, qty: qtyPay });
      orderPaymentMap.set(order.id, entry);
    }

    if (Math.abs(paymentTotal - expectedTotal) > 0.05) {
      throw new Error(
        `Payment total (${paymentTotal.toFixed(2)}) must match selected items total (${expectedTotal.toFixed(2)}).`,
      );
    }

    const divisionId = waiterOrders[0]?.division_id || 1;
    const openSession = await tx.getOpenCashSession(divisionId, true);

    // Allocate payment lines proportionally/sequentially across the affected orders
    const orderEntries = Array.from(orderPaymentMap.values());
    const remainingMethodAmounts = normalized.map((p) => ({ ...p }));

    const updatedOrders: WaiterOrder[] = [];
    for (const entry of orderEntries) {
      const lockedOrder = (await tx.getWaiterOrderById(entry.order.id, true))!;
      const applyToOrder = Math.min(entry.amount, lockedOrder.balance_due);
      let leftForOrder = applyToOrder;

      for (const m of remainingMethodAmounts) {
        if (leftForOrder <= 0) break;
        if (m.amount <= 0) continue;
        const take = round2(Math.min(leftForOrder, m.amount));
        if (take <= 0) continue;

        const col = await tx.insertWaiterCollection({
          division_id: lockedOrder.division_id,
          waiter_id: lockedOrder.waiter_id,
          waiter_order_id: lockedOrder.id,
          amount: take,
          payment_method: m.payment_method,
          reference_code: m.reference_code,
          notes:
            (input.notes || '').trim() ||
            `Itemized payment: ${entry.items.map((x) => `${x.qty}x ${x.name}`).join(', ')}`,
          recorded_by: admin.full_name,
        });

        await tx.insertPayment({
          division_id: lockedOrder.division_id,
          sale_id: null,
          waiter_collection_id: col.id,
          payment_method: m.payment_method,
          amount: take,
          reference_code: m.reference_code,
          recorded_by: admin.full_name,
        });

        if (m.payment_method === 'cash' && openSession) {
          await tx.insertCashMovement({
            division_id: lockedOrder.division_id,
            cash_session_id: openSession.id,
            movement_type: 'waiter_cash',
            amount: take,
            description: `Waiter Item Payment (${waiter.name} · ${lockedOrder.order_number})`,
            reference_type: 'waiter_collection',
            reference_id: col.id,
            recorded_by: admin.full_name,
          });
        }

        m.amount = round2(m.amount - take);
        leftForOrder = round2(leftForOrder - take);
      }

      const newCollected = round2(lockedOrder.amount_collected + applyToOrder);
      const newBalance = Math.max(0, round2(lockedOrder.total_amount - newCollected));
      const newStatus: WaiterOrder['status'] = newBalance === 0 ? 'settled' : 'partial';

      await tx.updateWaiterOrderTotals(
        lockedOrder.id,
        lockedOrder.total_amount,
        newCollected,
        newBalance,
        newStatus,
      );

      await tx.insertAuditLog({
        administrator_id: admin.id,
        actor_name: admin.full_name,
        division_id: lockedOrder.division_id,
        action: 'WAITER_ITEMS_PAID',
        entity_type: 'waiter_order',
        entity_id: lockedOrder.id,
        details: {
          order_number: lockedOrder.order_number,
          waiter: waiter.name,
          paid_items: entry.items,
          amount: applyToOrder,
        },
        ip_address: ip,
      });

      updatedOrders.push((await tx.getWaiterOrderById(lockedOrder.id))!);
    }

    return { total_paid: expectedTotal, orders: updatedOrders };
  });
}

/**
 * Pays ALL pending drinks across all open/partial tabs for a waiter at once.
 */
export async function settleAllWaiterOrdersService(
  waiterId: number,
  input: {
    payments: WaiterPaymentLineInput[];
    notes?: string;
  },
  admin: Administrator,
  ip: string,
): Promise<{ total_settled: number; orders: WaiterOrder[] }> {
  const normalized = normalizePayments(input.payments);
  const paymentTotal = round2(normalized.reduce((s, p) => s + p.amount, 0));

  return getStore().withTransaction(async (tx) => {
    const waiter = await tx.getWaiterById(waiterId);
    if (!waiter) throw new Error('Waiter not found.');

    const allOrders = await tx.listWaiterOrders({ waiterId });
    const pendingOrders = allOrders.filter((o) => o.balance_due > 0);
    if (pendingOrders.length === 0) {
      throw new Error(`${waiter.name} has no pending drinks awaiting payment.`);
    }

    const totalOutstanding = round2(pendingOrders.reduce((s, o) => s + o.balance_due, 0));
    if (Math.abs(paymentTotal - totalOutstanding) > 0.05) {
      throw new Error(
        `Payment total (${paymentTotal.toFixed(2)}) must equal total waiter balance (${totalOutstanding.toFixed(2)}).`,
      );
    }

    const divisionId = pendingOrders[0].division_id;
    const openSession = await tx.getOpenCashSession(divisionId, true);
    const remainingMethodAmounts = normalized.map((p) => ({ ...p }));
    const settledOrders: WaiterOrder[] = [];

    for (const o of pendingOrders) {
      const lockedOrder = (await tx.getWaiterOrderById(o.id, true))!;
      let leftForOrder = lockedOrder.balance_due;

      for (const m of remainingMethodAmounts) {
        if (leftForOrder <= 0) break;
        if (m.amount <= 0) continue;
        const take = round2(Math.min(leftForOrder, m.amount));
        if (take <= 0) continue;

        const col = await tx.insertWaiterCollection({
          division_id: lockedOrder.division_id,
          waiter_id: lockedOrder.waiter_id,
          waiter_order_id: lockedOrder.id,
          amount: take,
          payment_method: m.payment_method,
          reference_code: m.reference_code,
          notes: (input.notes || '').trim() || `Full waiter settlement (${waiter.name})`,
          recorded_by: admin.full_name,
        });

        await tx.insertPayment({
          division_id: lockedOrder.division_id,
          sale_id: null,
          waiter_collection_id: col.id,
          payment_method: m.payment_method,
          amount: take,
          reference_code: m.reference_code,
          recorded_by: admin.full_name,
        });

        if (m.payment_method === 'cash' && openSession) {
          await tx.insertCashMovement({
            division_id: lockedOrder.division_id,
            cash_session_id: openSession.id,
            movement_type: 'waiter_cash',
            amount: take,
            description: `Full Waiter Settlement (${waiter.name} · ${lockedOrder.order_number})`,
            reference_type: 'waiter_collection',
            reference_id: col.id,
            recorded_by: admin.full_name,
          });
        }

        m.amount = round2(m.amount - take);
        leftForOrder = round2(leftForOrder - take);
      }

      for (const it of lockedOrder.items ?? []) {
        if ((it.qty_paid || 0) < it.qty_sold) {
          await tx.updateWaiterOrderItemPaid(it.id, it.qty_sold);
        }
      }

      await tx.updateWaiterOrderTotals(
        lockedOrder.id,
        lockedOrder.total_amount,
        lockedOrder.total_amount,
        0,
        'settled',
      );

      await tx.insertAuditLog({
        administrator_id: admin.id,
        actor_name: admin.full_name,
        division_id: lockedOrder.division_id,
        action: 'WAITER_ORDER_SETTLED_ALL',
        entity_type: 'waiter_order',
        entity_id: lockedOrder.id,
        details: {
          order_number: lockedOrder.order_number,
          waiter: waiter.name,
          amount: lockedOrder.balance_due,
        },
        ip_address: ip,
      });

      settledOrders.push((await tx.getWaiterOrderById(lockedOrder.id))!);
    }

    return { total_settled: totalOutstanding, orders: settledOrders };
  });
}

export async function getWaiterAccountabilityService(filters?: {
  divisionId?: number;
  from?: string;
  to?: string;
}) {
  return getStore().read(async (tx) => {
    const waiters = await tx.listWaiters();
    const orders = await tx.listWaiterOrders(filters);
    const sales = await tx.listSales(filters);

    return waiters.map((w) => {
      const wOrders = orders.filter((o) => o.waiter_id === w.id);
      const wSales = sales.filter((s) => s.waiter_id === w.id && s.status !== 'refunded');

      let productsIssued = 0;
      let productsReturned = 0;
      let productsSold = 0;
      let orderTotal = 0;
      let orderCollected = 0;
      let outstandingBalance = 0;

      for (const o of wOrders) {
        orderTotal = round2(orderTotal + o.total_amount);
        orderCollected = round2(orderCollected + o.amount_collected);
        outstandingBalance = round2(outstandingBalance + o.balance_due);
        for (const it of o.items ?? []) {
          productsIssued = round4(productsIssued + it.qty_issued);
          productsReturned = round4(productsReturned + it.qty_returned);
          productsSold = round4(productsSold + it.qty_sold);
        }
      }

      let posSalesTotal = 0;
      let posSalesCollected = 0;
      let posSalesBalance = 0;
      let posItemsSold = 0;
      for (const s of wSales) {
        posSalesTotal = round2(posSalesTotal + s.total_amount);
        posSalesCollected = round2(posSalesCollected + s.amount_paid);
        posSalesBalance = round2(posSalesBalance + s.balance_due);
        for (const it of s.items ?? []) {
          posItemsSold = round4(posItemsSold + (it.quantity - it.refunded_qty));
        }
      }

      return {
        waiter_id: w.id,
        waiter_name: w.name,
        waiter_code: w.code,
        active: w.active,
        orders_assigned: wOrders.length + wSales.length,
        products_issued: round4(productsIssued + posItemsSold),
        products_returned: productsReturned,
        products_sold: round4(productsSold + posItemsSold),
        total_billed: round2(orderTotal + posSalesTotal),
        money_collected: round2(orderCollected + posSalesCollected),
        outstanding_balance: round2(outstandingBalance + posSalesBalance),
      };
    });
  });
}
