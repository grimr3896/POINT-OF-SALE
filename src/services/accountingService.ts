import { getStore } from '../db/index.ts';
import type {
  Administrator,
  CashMovement,
  CashSession,
  DashboardSummary,
  DivisionScope,
  Expense,
  PaymentMethod,
  Reconciliation,
} from '../types/pos.ts';
import { assertNonNegative, assertPositive, round2, round4, toNum } from '../utils/money.ts';

const VALID_METHODS: PaymentMethod[] = ['cash', 'mpesa', 'card', 'bank_transfer'];

export async function createExpenseService(
  input: {
    division_id?: number;
    category_id?: number | null;
    category_name: string;
    description: string;
    amount: number;
    expense_date: string;
    payment_method: PaymentMethod;
    responsible_person: string;
    reference_code?: string;
    is_adjustment?: boolean;
    adjustment_of_id?: number | null;
  },
  admin: Administrator,
  ip: string,
): Promise<Expense> {
  const divisionId = input.division_id || 1;
  if (!VALID_METHODS.includes(input.payment_method)) {
    throw new Error('Invalid payment method.');
  }
  const description = (input.description || '').trim();
  if (!description) throw new Error('Expense description is required.');
  const responsiblePerson = (input.responsible_person || '').trim() || admin.full_name;
  const amount = round2(toNum(input.amount));
  if (!input.is_adjustment && amount <= 0) {
    throw new Error('Expense amount must be greater than zero.');
  }
  if (input.is_adjustment && amount === 0) {
    throw new Error('Adjustment amount must be non-zero.');
  }

  return getStore().withTransaction(async (tx) => {
    const division = await tx.getDivisionById(divisionId);
    if (!division) throw new Error('Ledger division not found.');

    const cats = await tx.listExpenseCategories();
    const matchedCat = input.category_id
      ? cats.find((c) => c.id === input.category_id)
      : cats.find((c) => c.name.toLowerCase() === (input.category_name || '').trim().toLowerCase());

    const categoryName = matchedCat?.name || (input.category_name || '').trim() || 'Miscellaneous';

    const expense = await tx.insertExpense({
      division_id: division.id,
      category_id: matchedCat?.id ?? null,
      category_name: categoryName,
      description,
      amount,
      expense_date: (input.expense_date || new Date().toISOString().slice(0, 10)).slice(0, 10),
      payment_method: input.payment_method,
      responsible_person: responsiblePerson,
      reference_code: (input.reference_code || '').trim(),
      is_adjustment: Boolean(input.is_adjustment),
      adjustment_of_id: input.adjustment_of_id ?? null,
      recorded_by: admin.full_name,
    });

    if (input.payment_method === 'cash' && amount > 0) {
      const openSession = await tx.getOpenCashSession(division.id, true);
      if (openSession) {
        await tx.insertCashMovement({
          division_id: division.id,
          cash_session_id: openSession.id,
          movement_type: 'cash_expense',
          amount,
          description: `Expense (${categoryName}): ${description}`,
          reference_type: 'expense',
          reference_id: expense.id,
          recorded_by: admin.full_name,
        });
      }
    }

    await tx.insertAuditLog({
      administrator_id: admin.id,
      actor_name: admin.full_name,
      division_id: division.id,
      action: input.is_adjustment ? 'EXPENSE_ADJUSTED' : 'EXPENSE_RECORDED',
      entity_type: 'expense',
      entity_id: expense.id,
      details: {
        category: categoryName,
        amount,
        payment_method: input.payment_method,
        division: division.name,
      },
      ip_address: ip,
    });

    return expense;
  });
}

export function computeSessionCashSummary(session: CashSession, movements: CashMovement[]) {
  let cashSales = 0;
  let waiterCash = 0;
  let cashExpenses = 0;
  let cashWithdrawals = 0;
  let cashDeposits = 0;
  let cashRefunds = 0;

  for (const m of movements) {
    if (m.movement_type === 'cash_sale') cashSales = round2(cashSales + m.amount);
    else if (m.movement_type === 'waiter_cash') waiterCash = round2(waiterCash + m.amount);
    else if (m.movement_type === 'cash_expense') cashExpenses = round2(cashExpenses + m.amount);
    else if (m.movement_type === 'withdrawal') cashWithdrawals = round2(cashWithdrawals + m.amount);
    else if (m.movement_type === 'deposit') cashDeposits = round2(cashDeposits + m.amount);
    else if (m.movement_type === 'refund') cashRefunds = round2(cashRefunds + m.amount);
  }

  const cashReceived = round2(cashSales + waiterCash);
  // Expected Closing Cash = Opening Cash + Cash Received - Cash Expenses - Cash Withdrawals + Cash Deposits (- Cash Refunds)
  const expectedClosing = round2(
    session.opening_balance +
      cashReceived -
      cashExpenses -
      cashWithdrawals +
      cashDeposits -
      cashRefunds,
  );

  return {
    openingCash: session.opening_balance,
    cashSales,
    waiterCash,
    cashReceived,
    cashExpenses,
    cashWithdrawals,
    cashDeposits,
    cashRefunds,
    expectedClosing,
  };
}

export async function openCashSessionService(
  divisionId: number,
  openingBalance: number,
  notes: string,
  admin: Administrator,
  ip: string,
): Promise<CashSession> {
  const opening = assertNonNegative(round2(toNum(openingBalance, 0)), 'Opening cash balance');

  return getStore().withTransaction(async (tx) => {
    const division = await tx.getDivisionById(divisionId);
    if (!division) throw new Error('Accounting division not found.');

    const existingOpen = await tx.getOpenCashSession(divisionId, true);
    if (existingOpen) {
      throw new Error(`A cash session is already open for ${division.name}.`);
    }

    const session = await tx.insertCashSession({
      division_id: divisionId,
      opening_balance: opening,
      expected_closing: null,
      actual_closing: null,
      variance: null,
      status: 'open',
      notes: (notes || '').trim(),
      opened_by: admin.full_name,
      closed_by: null,
      closed_at: null,
    });

    await tx.insertCashMovement({
      division_id: divisionId,
      cash_session_id: session.id,
      movement_type: 'opening',
      amount: opening,
      description: `Opening Cash Balance (${division.name})`,
      reference_type: 'cash_session',
      reference_id: session.id,
      recorded_by: admin.full_name,
    });

    await tx.insertAuditLog({
      administrator_id: admin.id,
      actor_name: admin.full_name,
      division_id: divisionId,
      action: 'CASH_SESSION_OPENED',
      entity_type: 'cash_session',
      entity_id: session.id,
      details: { opening_balance: opening, division: division.name },
      ip_address: ip,
    });

    return session;
  });
}

export async function recordCashMovementService(
  divisionId: number,
  input: {
    movement_type: 'deposit' | 'withdrawal';
    amount: number;
    description: string;
  },
  admin: Administrator,
  ip: string,
): Promise<CashMovement> {
  const amount = assertPositive(round2(toNum(input.amount)), 'Amount');
  const description = (input.description || '').trim();
  if (!description) throw new Error('Description is required for cash movements.');
  if (input.movement_type !== 'deposit' && input.movement_type !== 'withdrawal') {
    throw new Error('Movement type must be deposit or withdrawal.');
  }

  return getStore().withTransaction(async (tx) => {
    const session = await tx.getOpenCashSession(divisionId, true);
    if (!session) {
      throw new Error('Open a cash session for this division before recording cash deposits or withdrawals.');
    }

    const movements = await tx.listCashMovements({ sessionId: session.id });
    const summary = computeSessionCashSummary(session, movements);
    if (input.movement_type === 'withdrawal' && amount > summary.expectedClosing) {
      throw new Error(
        `Withdrawal (${amount.toFixed(2)}) exceeds available expected cash (${summary.expectedClosing.toFixed(2)}).`,
      );
    }

    const mov = await tx.insertCashMovement({
      division_id: divisionId,
      cash_session_id: session.id,
      movement_type: input.movement_type,
      amount,
      description,
      reference_type: 'manual_cash',
      reference_id: session.id,
      recorded_by: admin.full_name,
    });

    await tx.insertAuditLog({
      administrator_id: admin.id,
      actor_name: admin.full_name,
      division_id: divisionId,
      action: input.movement_type === 'deposit' ? 'CASH_DEPOSIT' : 'CASH_WITHDRAWAL',
      entity_type: 'cash_movement',
      entity_id: mov.id,
      details: { amount, description },
      ip_address: ip,
    });

    return mov;
  });
}

export async function closeAndReconcileCashSessionService(
  divisionId: number,
  input: { actual_cash: number; notes?: string },
  admin: Administrator,
  ip: string,
): Promise<{ session: CashSession; reconciliation: Reconciliation }> {
  const actualCash = assertNonNegative(round2(toNum(input.actual_cash)), 'Actual closing cash');

  return getStore().withTransaction(async (tx) => {
    const session = await tx.getOpenCashSession(divisionId, true);
    if (!session) throw new Error('No open cash session found for this division.');

    const movements = await tx.listCashMovements({ sessionId: session.id });
    const summary = computeSessionCashSummary(session, movements);
    const variance = round2(actualCash - summary.expectedClosing);

    const closedSession = await tx.closeCashSession(session.id, {
      expected_closing: summary.expectedClosing,
      actual_closing: actualCash,
      variance,
      closed_by: admin.full_name,
      notes: (input.notes || '').trim(),
    });

    const reconciliation = await tx.insertReconciliation({
      division_id: divisionId,
      cash_session_id: session.id,
      opening_cash: summary.openingCash,
      cash_sales: summary.cashReceived,
      cash_expenses: summary.cashExpenses,
      cash_withdrawals: summary.cashWithdrawals,
      cash_deposits: summary.cashDeposits,
      cash_refunds: summary.cashRefunds,
      expected_cash: summary.expectedClosing,
      actual_cash: actualCash,
      difference: variance,
      notes: (input.notes || '').trim(),
      reconciled_by: admin.full_name,
    });

    await tx.insertAuditLog({
      administrator_id: admin.id,
      actor_name: admin.full_name,
      division_id: divisionId,
      action: 'CASH_RECONCILED',
      entity_type: 'reconciliation',
      entity_id: reconciliation.id,
      details: {
        expected_cash: summary.expectedClosing,
        actual_cash: actualCash,
        difference: variance,
      },
      ip_address: ip,
    });

    return { session: closedSession, reconciliation };
  });
}

export async function getCashStateService(divisionId: number) {
  return getStore().read(async (tx) => {
    const openSession = await tx.getOpenCashSession(divisionId);
    const sessions = await tx.listCashSessions(divisionId);
    const reconciliations = await tx.listReconciliations({ divisionId });
    const movements = openSession
      ? await tx.listCashMovements({ sessionId: openSession.id })
      : await tx.listCashMovements({ divisionId });

    const liveSummary = openSession
      ? computeSessionCashSummary(openSession, movements)
      : null;

    return {
      openSession,
      liveSummary,
      movements,
      sessions,
      reconciliations,
    };
  });
}

async function resolveScope(scope: DivisionScope): Promise<{
  divisionId?: number;
  divisionName: string;
  divAId: number;
  divBId: number;
}> {
  return getStore().read(async (tx) => {
    const divisions = await tx.listDivisions();
    const divA = divisions.find((d) => d.code === 'A') ?? divisions[0];
    const divB = divisions.find((d) => d.code === 'B') ?? divisions[1];
    const divAId = divA?.id ?? 1;
    const divBId = divB?.id ?? 2;

    if (scope === 'CONSOLIDATED') {
      return {
        divisionId: undefined,
        divisionName: 'All Businesses (Consolidated)',
        divAId,
        divBId,
      };
    }
    const matched = scope === 'B' ? divB : divA;
    if (!matched) {
      return {
        divisionId: scope === 'B' ? divBId : divAId,
        divisionName: scope === 'B' ? 'Admin 2' : 'Admin 1',
        divAId,
        divBId,
      };
    }
    return {
      divisionId: matched.id,
      divisionName: matched.name,
      divAId,
      divBId,
    };
  });
}

function splitTotalBySubtotals(
  total: number,
  subA: number,
  subB: number,
  targetIsA: boolean,
): number {
  if (subA <= 0 && subB <= 0) return 0;
  if (subB <= 0) return targetIsA ? total : 0;
  if (subA <= 0) return targetIsA ? 0 : total;
  const shareA = round2((total * subA) / (subA + subB));
  return targetIsA ? shareA : round2(total - shareA);
}

interface ScopedOrderShare {
  hasItems: boolean;
  revenue: number;
  tax: number;
  cogs: number;
  paid: number;
  balanceDue: number;
  shareRatio: number; // exact proportion of total used to split payments
}

function getSaleShareForDivision(
  sale: {
    division_id: number;
    subtotal: number;
    tax_amount: number;
    total_amount: number;
    amount_paid: number;
    balance_due: number;
    items?: Array<{
      product_id: number;
      quantity: number;
      refunded_qty: number;
      unit_cost: number;
      line_total: number;
    }>;
  },
  targetDivisionId: number | undefined,
  divAId: number,
  productDivMap: Map<number, number>,
): ScopedOrderShare {
  const items = sale.items ?? [];
  if (!targetDivisionId) {
    let cogs = 0;
    for (const it of items) {
      const netQty = Math.max(0, it.quantity - it.refunded_qty);
      cogs = round2(cogs + netQty * it.unit_cost);
    }
    return {
      hasItems: true,
      revenue: sale.total_amount,
      tax: sale.tax_amount,
      cogs,
      paid: sale.amount_paid,
      balanceDue: sale.balance_due,
      shareRatio: 1,
    };
  }

  let subA = 0;
  let subB = 0;
  let targetSub = 0;
  let targetCogs = 0;
  let hasTarget = false;

  for (const it of items) {
    const owner = productDivMap.get(it.product_id) ?? sale.division_id ?? divAId;
    if (owner === divAId) subA = round2(subA + it.line_total);
    else subB = round2(subB + it.line_total);

    if (owner === targetDivisionId) {
      hasTarget = true;
      targetSub = round2(targetSub + it.line_total);
      const netQty = Math.max(0, it.quantity - it.refunded_qty);
      targetCogs = round2(targetCogs + netQty * it.unit_cost);
    }
  }

  if (!hasTarget) {
    return { hasItems: false, revenue: 0, tax: 0, cogs: 0, paid: 0, balanceDue: 0, shareRatio: 0 };
  }

  const targetIsA = targetDivisionId === divAId;
  const otherSub = targetIsA ? subB : subA;
  if (otherSub <= 0) {
    return {
      hasItems: true,
      revenue: sale.total_amount,
      tax: sale.tax_amount,
      cogs: targetCogs,
      paid: sale.amount_paid,
      balanceDue: sale.balance_due,
      shareRatio: 1,
    };
  }

  const revenue = splitTotalBySubtotals(sale.total_amount, subA, subB, targetIsA);
  const tax = splitTotalBySubtotals(sale.tax_amount, subA, subB, targetIsA);
  const paid = splitTotalBySubtotals(sale.amount_paid, subA, subB, targetIsA);
  const balanceDue = splitTotalBySubtotals(sale.balance_due, subA, subB, targetIsA);
  const totalSub = subA + subB;
  const shareRatio = totalSub > 0 ? targetSub / totalSub : 0;

  return { hasItems: true, revenue, tax, cogs: targetCogs, paid, balanceDue, shareRatio };
}

function getWaiterOrderShareForDivision(
  wo: {
    division_id: number;
    total_amount: number;
    amount_collected: number;
    balance_due: number;
    items?: Array<{
      product_id: number;
      qty_sold: number;
      unit_cost: number;
      line_total: number;
    }>;
  },
  targetDivisionId: number | undefined,
  divAId: number,
  productDivMap: Map<number, number>,
): ScopedOrderShare {
  const items = wo.items ?? [];
  if (!targetDivisionId) {
    let cogs = 0;
    for (const it of items) {
      cogs = round2(cogs + it.qty_sold * it.unit_cost);
    }
    return {
      hasItems: true,
      revenue: wo.total_amount,
      tax: 0,
      cogs,
      paid: wo.amount_collected,
      balanceDue: wo.balance_due,
      shareRatio: 1,
    };
  }

  let subA = 0;
  let subB = 0;
  let targetSub = 0;
  let targetCogs = 0;
  let hasTarget = false;

  for (const it of items) {
    const owner = productDivMap.get(it.product_id) ?? wo.division_id ?? divAId;
    if (owner === divAId) subA = round2(subA + it.line_total);
    else subB = round2(subB + it.line_total);

    if (owner === targetDivisionId) {
      hasTarget = true;
      targetSub = round2(targetSub + it.line_total);
      targetCogs = round2(targetCogs + it.qty_sold * it.unit_cost);
    }
  }

  if (!hasTarget) {
    return { hasItems: false, revenue: 0, tax: 0, cogs: 0, paid: 0, balanceDue: 0, shareRatio: 0 };
  }

  const targetIsA = targetDivisionId === divAId;
  const otherSub = targetIsA ? subB : subA;
  if (otherSub <= 0) {
    return {
      hasItems: true,
      revenue: wo.total_amount,
      tax: 0,
      cogs: targetCogs,
      paid: wo.amount_collected,
      balanceDue: wo.balance_due,
      shareRatio: 1,
    };
  }

  const revenue = splitTotalBySubtotals(wo.total_amount, subA, subB, targetIsA);
  const paid = splitTotalBySubtotals(wo.amount_collected, subA, subB, targetIsA);
  const balanceDue = splitTotalBySubtotals(wo.balance_due, subA, subB, targetIsA);
  const totalSub = subA + subB;
  const shareRatio = totalSub > 0 ? targetSub / totalSub : 0;

  return { hasItems: true, revenue, tax: 0, cogs: targetCogs, paid, balanceDue, shareRatio };
}

function getRefundShareForDivision(
  refund: {
    division_id: number;
    total_refund_amount: number;
    items?: Array<{ product_id: number; refund_amount: number }>;
  },
  targetDivisionId: number | undefined,
  divAId: number,
  productDivMap: Map<number, number>,
): number {
  if (!targetDivisionId) return refund.total_refund_amount;
  const items = refund.items ?? [];
  if (items.length === 0) {
    return refund.division_id === targetDivisionId ? refund.total_refund_amount : 0;
  }
  let sum = 0;
  for (const ri of items) {
    const owner = productDivMap.get(ri.product_id) ?? refund.division_id ?? divAId;
    if (owner === targetDivisionId) {
      sum = round2(sum + ri.refund_amount);
    }
  }
  return sum;
}

export async function getDashboardSummaryService(
  scope: DivisionScope,
  filters?: { from?: string; to?: string },
): Promise<DashboardSummary> {
  const { divisionId, divisionName, divAId } = await resolveScope(scope);

  return getStore().read(async (tx) => {
    const [allProducts, sales, refunds, expenses, purchases, payments, waiterOrders] = await Promise.all([
      tx.listProducts(true),
      tx.listSales({ from: filters?.from, to: filters?.to }),
      tx.listRefunds({ from: filters?.from, to: filters?.to }),
      tx.listExpenses({ divisionId, from: filters?.from, to: filters?.to }),
      tx.listPurchases({ divisionId, from: filters?.from, to: filters?.to }),
      tx.listPayments({ from: filters?.from, to: filters?.to }),
      tx.listWaiterOrders({ from: filters?.from, to: filters?.to }),
    ]);

    const productDivMap = new Map<number, number>();
    for (const p of allProducts) {
      productDivMap.set(p.id, p.division_id ?? divAId);
    }
    const products = allProducts.filter((p) => p.active);

    const now = new Date();
    const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const dayOfWeek = now.getUTCDay();
    const startOfWeek = new Date(startOfToday);
    startOfWeek.setUTCDate(startOfWeek.getUTCDate() - dayOfWeek);
    const startOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

    let salesToday = 0;
    let salesThisWeek = 0;
    let salesThisMonth = 0;
    let totalRevenue = 0;
    let totalCogs = 0;
    let outstandingSalesBalance = 0;

    const saleShareRatioMap = new Map<number, number>();
    const recentScopedSales = [];

    for (const s of sales) {
      const share = getSaleShareForDivision(s, divisionId, divAId, productDivMap);
      saleShareRatioMap.set(s.id, share.shareRatio);
      if (!share.hasItems) continue;

      recentScopedSales.push(s);
      const dt = new Date(s.created_at);
      totalRevenue = round2(totalRevenue + share.revenue);
      totalCogs = round2(totalCogs + share.cogs);
      outstandingSalesBalance = round2(outstandingSalesBalance + share.balanceDue);
      if (dt >= startOfToday) salesToday = round2(salesToday + share.revenue);
      if (dt >= startOfWeek) salesThisWeek = round2(salesThisWeek + share.revenue);
      if (dt >= startOfMonth) salesThisMonth = round2(salesThisMonth + share.revenue);
    }

    let outstandingWaiterBalance = 0;
    const waiterColRatioMap = new Map<number, number>();
    for (const wo of waiterOrders) {
      const share = getWaiterOrderShareForDivision(wo, divisionId, divAId, productDivMap);
      for (const col of wo.collections ?? []) {
        waiterColRatioMap.set(col.id, share.shareRatio);
      }
      if (!share.hasItems) continue;

      const dt = new Date(wo.created_at);
      totalRevenue = round2(totalRevenue + share.revenue);
      totalCogs = round2(totalCogs + share.cogs);
      outstandingWaiterBalance = round2(outstandingWaiterBalance + share.balanceDue);
      if (dt >= startOfToday) salesToday = round2(salesToday + share.revenue);
      if (dt >= startOfWeek) salesThisWeek = round2(salesThisWeek + share.revenue);
      if (dt >= startOfMonth) salesThisMonth = round2(salesThisMonth + share.revenue);
    }

    const totalRefunds = round2(
      refunds.reduce(
        (sum, r) => sum + getRefundShareForDivision(r, divisionId, divAId, productDivMap),
        0,
      ),
    );
    const netSales = round2(totalRevenue - totalRefunds);
    const grossProfit = round2(netSales - totalCogs);
    const totalExpenses = round2(expenses.reduce((sum, e) => sum + e.amount, 0));
    const netProfit = round2(grossProfit - totalExpenses);
    const totalPurchases = round2(purchases.reduce((sum, p) => sum + p.total_amount, 0));
    const outstandingSupplierBalance = round2(
      purchases.reduce((sum, p) => sum + p.balance_due, 0),
    );

    const scopedProducts = divisionId
      ? products.filter((p) => (p.division_id ?? divAId) === divisionId)
      : products;

    let inventoryValue = 0;
    const lowStockProducts = [];
    for (const p of scopedProducts) {
      const unitCost =
        p.is_bottle && p.bottle_volume_ml > 0 ? p.buying_price / p.bottle_volume_ml : p.buying_price;
      inventoryValue = round2(inventoryValue + p.stock_quantity * unitCost);
      if (p.stock_quantity <= p.min_stock_level) {
        lowStockProducts.push(p);
      }
    }

    const paymentBreakdown: Record<PaymentMethod, number> = {
      cash: 0,
      mpesa: 0,
      card: 0,
      bank_transfer: 0,
    };
    for (const pay of payments) {
      let ratio = 1;
      if (divisionId) {
        if (pay.sale_id && saleShareRatioMap.has(pay.sale_id)) {
          ratio = saleShareRatioMap.get(pay.sale_id)!;
        } else if (pay.waiter_collection_id && waiterColRatioMap.has(pay.waiter_collection_id)) {
          ratio = waiterColRatioMap.get(pay.waiter_collection_id)!;
        } else {
          ratio = pay.division_id === divisionId ? 1 : 0;
        }
      }
      if (ratio <= 0) continue;
      paymentBreakdown[pay.payment_method] = round2(
        paymentBreakdown[pay.payment_method] + round2(pay.amount * ratio),
      );
    }

    return {
      scope,
      divisionName,
      salesToday,
      salesThisWeek,
      salesThisMonth,
      totalRevenue,
      totalRefunds,
      netSales,
      totalCogs,
      grossProfit,
      totalExpenses,
      netProfit,
      totalPurchases,
      inventoryValue,
      lowStockCount: lowStockProducts.length,
      lowStockProducts,
      outstandingSalesBalance,
      outstandingWaiterBalance,
      outstandingSupplierBalance,
      paymentBreakdown,
      recentSales: recentScopedSales.slice(0, 10),
    };
  });
}

export type ReportType =
  | 'daily_sales'
  | 'weekly_sales'
  | 'monthly_sales'
  | 'annual_sales'
  | 'product_performance'
  | 'inventory_valuation'
  | 'stock_movement'
  | 'expenses'
  | 'purchases'
  | 'profit_and_loss'
  | 'payment_methods'
  | 'waiter_accountability'
  | 'cash_reconciliation'
  | 'outstanding_balances';

function getPeriodKey(dateStr: string, mode: 'daily' | 'weekly' | 'monthly' | 'annual'): string {
  const d = new Date(dateStr);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  if (mode === 'daily') return `${y}-${m}-${day}`;
  if (mode === 'monthly') return `${y}-${m}`;
  if (mode === 'annual') return `${y}`;
  const copy = new Date(Date.UTC(y, d.getUTCMonth(), d.getUTCDate()));
  const weekday = copy.getUTCDay() || 7;
  copy.setUTCDate(copy.getUTCDate() - weekday + 1);
  return `Week of ${copy.toISOString().slice(0, 10)}`;
}

export interface ReportResult {
  title: string;
  scope: DivisionScope;
  divisionName: string;
  columns: string[];
  rows: Array<Array<string | number>>;
  totals?: Record<string, number>;
}

export async function generateReportService(
  reportType: ReportType,
  scope: DivisionScope,
  filters?: { from?: string; to?: string },
): Promise<ReportResult> {
  const { divisionId, divisionName, divAId } = await resolveScope(scope);

  return getStore().read<ReportResult>(async (tx): Promise<ReportResult> => {
    const allProducts = await tx.listProducts(true);
    const productDivMap = new Map<number, number>();
    for (const p of allProducts) {
      productDivMap.set(p.id, p.division_id ?? divAId);
    }

    if (
      reportType === 'daily_sales' ||
      reportType === 'weekly_sales' ||
      reportType === 'monthly_sales' ||
      reportType === 'annual_sales'
    ) {
      const mode =
        reportType === 'daily_sales'
          ? 'daily'
          : reportType === 'weekly_sales'
            ? 'weekly'
            : reportType === 'monthly_sales'
              ? 'monthly'
              : 'annual';
      const [sales, waiterOrders, refunds] = await Promise.all([
        tx.listSales({ from: filters?.from, to: filters?.to }),
        tx.listWaiterOrders({ from: filters?.from, to: filters?.to }),
        tx.listRefunds({ from: filters?.from, to: filters?.to }),
      ]);

      const buckets = new Map<
        string,
        { count: number; gross: number; tax: number; refunds: number; collected: number }
      >();

      const ensure = (key: string) => {
        if (!buckets.has(key)) {
          buckets.set(key, { count: 0, gross: 0, tax: 0, refunds: 0, collected: 0 });
        }
        return buckets.get(key)!;
      };

      for (const s of sales) {
        const share = getSaleShareForDivision(s, divisionId, divAId, productDivMap);
        if (!share.hasItems) continue;
        const b = ensure(getPeriodKey(s.created_at, mode));
        b.count += 1;
        b.gross = round2(b.gross + share.revenue);
        b.tax = round2(b.tax + share.tax);
        b.collected = round2(b.collected + share.paid);
      }
      for (const wo of waiterOrders) {
        const share = getWaiterOrderShareForDivision(wo, divisionId, divAId, productDivMap);
        if (!share.hasItems) continue;
        const b = ensure(getPeriodKey(wo.created_at, mode));
        b.count += 1;
        b.gross = round2(b.gross + share.revenue);
        b.collected = round2(b.collected + share.paid);
      }
      for (const rf of refunds) {
        const rfShare = getRefundShareForDivision(rf, divisionId, divAId, productDivMap);
        if (rfShare <= 0) continue;
        const b = ensure(getPeriodKey(rf.created_at, mode));
        b.refunds = round2(b.refunds + rfShare);
      }

      const sortedKeys = Array.from(buckets.keys()).sort().reverse();
      const rows = sortedKeys.map((k) => {
        const b = buckets.get(k)!;
        const net = round2(b.gross - b.refunds);
        return [k, b.count, b.gross, b.tax, b.refunds, net, b.collected];
      });

      const titleMap = {
        daily: 'Daily Sales Report',
        weekly: 'Weekly Sales Report',
        monthly: 'Monthly Sales Report',
        annual: 'Annual Sales Report',
      };

      return {
        title: titleMap[mode],
        scope,
        divisionName,
        columns: [
          'Period',
          'Transactions',
          'Gross Sales',
          'Tax',
          'Refunds',
          'Net Sales',
          'Collected',
        ],
        rows,
      };
    }

    if (reportType === 'product_performance') {
      const [sales, waiterOrders] = await Promise.all([
        tx.listSales({ from: filters?.from, to: filters?.to }),
        tx.listWaiterOrders({ from: filters?.from, to: filters?.to }),
      ]);
      const stats = new Map<
        string,
        { name: string; unit: string; qty: number; revenue: number; cogs: number }
      >();

      const add = (
        productId: number,
        fallbackDiv: number,
        name: string,
        unit: string,
        qty: number,
        revenue: number,
        cost: number,
      ) => {
        if (qty <= 0) return;
        const owner = productDivMap.get(productId) ?? fallbackDiv ?? divAId;
        if (divisionId && owner !== divisionId) return;
        const key = `${productId}:${unit}`;
        const cur = stats.get(key) ?? { name, unit, qty: 0, revenue: 0, cogs: 0 };
        cur.qty = round4(cur.qty + qty);
        cur.revenue = round2(cur.revenue + revenue);
        cur.cogs = round2(cur.cogs + qty * cost);
        stats.set(key, cur);
      };

      for (const s of sales) {
        for (const it of s.items ?? []) {
          const netQty = round4(it.quantity - it.refunded_qty);
          const ratio = it.quantity > 0 ? netQty / it.quantity : 0;
          add(
            it.product_id,
            s.division_id,
            it.product_name,
            it.unit_label,
            netQty,
            round2(it.line_total * ratio),
            it.unit_cost,
          );
        }
      }
      for (const wo of waiterOrders) {
        for (const it of wo.items ?? []) {
          add(
            it.product_id,
            wo.division_id,
            it.product_name,
            it.unit_label,
            it.qty_sold,
            it.line_total,
            it.unit_cost,
          );
        }
      }

      const rows = Array.from(stats.values())
        .sort((a, b) => b.revenue - a.revenue)
        .map((st) => [
          st.name,
          st.unit,
          st.qty,
          st.revenue,
          st.cogs,
          round2(st.revenue - st.cogs),
        ]);

      return {
        title: 'Product Performance Report',
        scope,
        divisionName,
        columns: ['Product', 'Unit Sold', 'Qty Sold', 'Revenue', 'COGS', 'Gross Margin'],
        rows,
      };
    }

    if (reportType === 'inventory_valuation') {
      const products = allProducts.filter((p) => p.active);
      const filtered = divisionId
        ? products.filter((p) => (p.division_id ?? divAId) === divisionId)
        : products;
      let totalCostVal = 0;
      let totalRetailVal = 0;
      const rows = filtered.map((p) => {
        const costPerBase =
          p.is_bottle && p.bottle_volume_ml > 0 ? p.buying_price / p.bottle_volume_ml : p.buying_price;
        const sellPerBase =
          p.is_bottle && p.bottle_volume_ml > 0 ? p.selling_price / p.bottle_volume_ml : p.selling_price;
        const costVal = round2(p.stock_quantity * costPerBase);
        const retailVal = round2(p.stock_quantity * sellPerBase);
        totalCostVal = round2(totalCostVal + costVal);
        totalRetailVal = round2(totalRetailVal + retailVal);
        const stockLabel = p.is_bottle
          ? `${p.available_bottles} btl (${p.stock_quantity}ml · ${p.available_shots} shots)`
          : `${p.stock_quantity} ${p.unit_name}`;
        return [
          p.sku,
          p.name,
          p.category_name || '-',
          stockLabel,
          p.buying_price,
          costVal,
          retailVal,
        ];
      });
      return {
        title: 'Inventory Valuation Report',
        scope,
        divisionName,
        columns: [
          'SKU',
          'Product',
          'Category',
          'On Hand',
          'Unit Cost',
          'Total Cost Value',
          'Est. Retail Value',
        ],
        rows,
        totals: { totalCostVal, totalRetailVal },
      };
    }

    if (reportType === 'stock_movement') {
      const moves = await tx.listInventoryMovements({
        from: filters?.from,
        to: filters?.to,
      });
      const scopedMoves = divisionId
        ? moves.filter((m) => (productDivMap.get(m.product_id) ?? m.division_id ?? divAId) === divisionId)
        : moves;
      return {
        title: 'Stock Movement Report',
        scope,
        divisionName,
        columns: ['Date', 'Product', 'Type', 'Delta', 'Balance After', 'Unit', 'Reason', 'By'],
        rows: scopedMoves.map((m) => [
          m.created_at.slice(0, 19).replace('T', ' '),
          m.product_name || String(m.product_id),
          m.movement_type,
          m.quantity_delta,
          m.balance_after,
          m.unit_label,
          m.reason,
          m.recorded_by,
        ]),
      };
    }

    if (reportType === 'expenses') {
      const expenses = await tx.listExpenses({ divisionId, from: filters?.from, to: filters?.to });
      const total = round2(expenses.reduce((s, e) => s + e.amount, 0));
      return {
        title: 'Expenses Report',
        scope,
        divisionName,
        columns: [
          'Date',
          'Category',
          'Description',
          'Method',
          'Responsible',
          'Amount',
          'Recorded By',
        ],
        rows: expenses.map((e) => [
          e.expense_date,
          e.category_name,
          e.description,
          e.payment_method,
          e.responsible_person,
          e.amount,
          e.recorded_by,
        ]),
        totals: { total },
      };
    }

    if (reportType === 'purchases') {
      const purchases = await tx.listPurchases({ divisionId, from: filters?.from, to: filters?.to });
      return {
        title: 'Purchases Report',
        scope,
        divisionName,
        columns: [
          'Date',
          'Purchase No.',
          'Supplier',
          'Status',
          'Total',
          'Paid',
          'Balance Due',
        ],
        rows: purchases.map((p) => [
          p.purchased_at.slice(0, 10),
          p.purchase_number,
          p.supplier_name || '-',
          p.payment_status,
          p.total_amount,
          p.amount_paid,
          p.balance_due,
        ]),
      };
    }

    if (reportType === 'profit_and_loss') {
      const summary = await getDashboardSummaryService(scope, filters);
      const expenses = await tx.listExpenses({ divisionId, from: filters?.from, to: filters?.to });
      const byCat = new Map<string, number>();
      for (const e of expenses) {
        byCat.set(e.category_name, round2((byCat.get(e.category_name) ?? 0) + e.amount));
      }
      const rows: Array<Array<string | number>> = [
        ['Gross Sales Revenue', summary.totalRevenue],
        ['Less: Refunds', -summary.totalRefunds],
        ['Net Sales Revenue', summary.netSales],
        ['Less: Cost of Goods Sold (COGS)', -summary.totalCogs],
        ['Gross Profit', summary.grossProfit],
        ...Array.from(byCat.entries()).map(([cat, amt]) => [`Expense: ${cat}`, -amt]),
        ['Total Operating Expenses', -summary.totalExpenses],
        ['Net Profit / (Loss)', summary.netProfit],
      ];
      return {
        title: 'Profit and Loss Statement',
        scope,
        divisionName,
        columns: ['Line Item', 'Amount'],
        rows,
        totals: {
          netSales: summary.netSales,
          grossProfit: summary.grossProfit,
          totalExpenses: summary.totalExpenses,
          netProfit: summary.netProfit,
        },
      };
    }

    if (reportType === 'payment_methods') {
      const [sales, waiterOrders, payments] = await Promise.all([
        tx.listSales({ from: filters?.from, to: filters?.to }),
        tx.listWaiterOrders({ from: filters?.from, to: filters?.to }),
        tx.listPayments({ from: filters?.from, to: filters?.to }),
      ]);
      const saleRatioMap = new Map<number, number>();
      for (const s of sales) {
        saleRatioMap.set(s.id, getSaleShareForDivision(s, divisionId, divAId, productDivMap).shareRatio);
      }
      const colRatioMap = new Map<number, number>();
      for (const wo of waiterOrders) {
        const share = getWaiterOrderShareForDivision(wo, divisionId, divAId, productDivMap);
        for (const c of wo.collections ?? []) colRatioMap.set(c.id, share.shareRatio);
      }

      const map = new Map<PaymentMethod, { count: number; total: number }>();
      for (const m of VALID_METHODS) map.set(m, { count: 0, total: 0 });
      for (const p of payments) {
        let ratio = 1;
        if (divisionId) {
          if (p.sale_id && saleRatioMap.has(p.sale_id)) ratio = saleRatioMap.get(p.sale_id)!;
          else if (p.waiter_collection_id && colRatioMap.has(p.waiter_collection_id)) {
            ratio = colRatioMap.get(p.waiter_collection_id)!;
          } else {
            ratio = p.division_id === divisionId ? 1 : 0;
          }
        }
        if (ratio <= 0) continue;
        const cur = map.get(p.payment_method)!;
        cur.count += 1;
        cur.total = round2(cur.total + round2(p.amount * ratio));
      }
      return {
        title: 'Payment Methods Report',
        scope,
        divisionName,
        columns: ['Payment Method', 'Transactions', 'Total Amount'],
        rows: Array.from(map.entries()).map(([method, v]) => [method.toUpperCase(), v.count, v.total]),
      };
    }

    if (reportType === 'waiter_accountability') {
      const waiters = await tx.listWaiters();
      const orders = await tx.listWaiterOrders({ from: filters?.from, to: filters?.to });
      const sales = await tx.listSales({ from: filters?.from, to: filters?.to });

      const rows = waiters.map((w) => {
        const wOrders = orders.filter((o) => o.waiter_id === w.id);
        const wSales = sales.filter((s) => s.waiter_id === w.id && s.status !== 'refunded');
        let orderCount = 0;
        let issued = 0;
        let returned = 0;
        let sold = 0;
        let billed = 0;
        let collected = 0;
        let outstanding = 0;

        for (const o of wOrders) {
          const share = getWaiterOrderShareForDivision(o, divisionId, divAId, productDivMap);
          if (!share.hasItems) continue;
          orderCount += 1;
          billed = round2(billed + share.revenue);
          collected = round2(collected + share.paid);
          outstanding = round2(outstanding + share.balanceDue);
          for (const it of o.items ?? []) {
            const owner = productDivMap.get(it.product_id) ?? o.division_id ?? divAId;
            if (divisionId && owner !== divisionId) continue;
            issued = round4(issued + it.qty_issued);
            returned = round4(returned + it.qty_returned);
            sold = round4(sold + it.qty_sold);
          }
        }
        for (const s of wSales) {
          const share = getSaleShareForDivision(s, divisionId, divAId, productDivMap);
          if (!share.hasItems) continue;
          orderCount += 1;
          billed = round2(billed + share.revenue);
          collected = round2(collected + share.paid);
          outstanding = round2(outstanding + share.balanceDue);
          for (const it of s.items ?? []) {
            const owner = productDivMap.get(it.product_id) ?? s.division_id ?? divAId;
            if (divisionId && owner !== divisionId) continue;
            const q = round4(it.quantity - it.refunded_qty);
            issued = round4(issued + q);
            sold = round4(sold + q);
          }
        }
        return [
          w.name,
          w.code,
          orderCount,
          issued,
          returned,
          sold,
          billed,
          collected,
          outstanding,
        ];
      });

      return {
        title: 'Waiter Accountability Report',
        scope,
        divisionName,
        columns: [
          'Waiter',
          'Code',
          'Orders',
          'Issued',
          'Returned',
          'Sold',
          'Total Billed',
          'Collected',
          'Outstanding',
        ],
        rows,
      };
    }

    if (reportType === 'cash_reconciliation') {
      const recs = await tx.listReconciliations({ divisionId, from: filters?.from, to: filters?.to });
      return {
        title: 'Cash Reconciliation Report',
        scope,
        divisionName,
        columns: [
          'Date',
          'Opening',
          'Cash In',
          'Cash Expenses',
          'Withdrawals',
          'Deposits',
          'Expected',
          'Actual',
          'Difference',
          'By',
        ],
        rows: recs.map((r) => [
          r.reconciliation_date.slice(0, 16).replace('T', ' '),
          r.opening_cash,
          r.cash_sales,
          r.cash_expenses,
          r.cash_withdrawals,
          r.cash_deposits,
          r.expected_cash,
          r.actual_cash,
          r.difference,
          r.reconciled_by,
        ]),
      };
    }

    // outstanding_balances
    const [sales, waiterOrders, purchases] = await Promise.all([
      tx.listSales({ from: filters?.from, to: filters?.to }),
      tx.listWaiterOrders({ from: filters?.from, to: filters?.to }),
      tx.listPurchases({ divisionId, from: filters?.from, to: filters?.to }),
    ]);

    const rows: Array<Array<string | number>> = [];
    for (const s of sales) {
      const share = getSaleShareForDivision(s, divisionId, divAId, productDivMap);
      if (share.hasItems && share.balanceDue > 0) {
        rows.push([
          'Customer Credit Sale',
          s.receipt_number,
          s.waiter_name || s.cashier_name,
          share.revenue,
          share.paid,
          share.balanceDue,
        ]);
      }
    }
    for (const wo of waiterOrders) {
      const share = getWaiterOrderShareForDivision(wo, divisionId, divAId, productDivMap);
      if (share.hasItems && share.balanceDue > 0) {
        rows.push([
          'Waiter Tab',
          wo.order_number,
          wo.waiter_name || '-',
          share.revenue,
          share.paid,
          share.balanceDue,
        ]);
      }
    }
    for (const p of purchases) {
      if (p.balance_due > 0) {
        rows.push([
          'Supplier Payable',
          p.purchase_number,
          p.supplier_name || '-',
          p.total_amount,
          p.amount_paid,
          p.balance_due,
        ]);
      }
    }

    return {
      title: 'Outstanding Balances Report',
      scope,
      divisionName,
      columns: ['Category', 'Reference', 'Party', 'Total', 'Paid', 'Balance Due'],
      rows,
    };
  });
}
