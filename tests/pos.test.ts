import assert from 'node:assert/strict';
import http from 'node:http';
import { createServerApp } from '../server.ts';

async function run() {
  process.env.DISABLE_SAMPLE_SEED = 'true';
  const app = await createServerApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  let adminToken = '';
  let cashierToken = '';

  async function req<T>(
    path: string,
    opts: { method?: string; body?: unknown; auth?: boolean; tokenOverride?: string } = {},
  ): Promise<{ status: number; data: T }> {
    const headers: Record<string, string> = {
      'X-Requested-With': 'XMLHttpRequest',
    };
    const activeToken = opts.tokenOverride ?? adminToken;
    if (opts.auth !== false && activeToken) {
      headers['Authorization'] = `Bearer ${activeToken}`;
    }
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(`${baseUrl}${path}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    return { status: res.status, data };
  }

  try {
    // 1. Health check
    const health = await req<{ status: string; database: { connected: boolean } }>('/api/health', {
      auth: false,
    });
    assert.equal(health.status, 200);
    assert.equal(health.data.database.connected, true);

    // 2. Protected route rejected before auth
    const unauth = await req('/api/products', { auth: false });
    assert.equal(unauth.status, 401);

    // 3. Initial setup + login validation
    const setup = await req<{ admin: { username: string; role: string }; token: string }>(
      '/api/auth/setup',
      {
        method: 'POST',
        auth: false,
        body: {
          username: 'admin',
          full_name: 'Galaxy Manager',
          email: 'manager@galaxyinn.test',
          password: 'StrongPassword123!',
        },
      },
    );
    assert.equal(setup.status, 201);
    assert.ok(setup.data.token);
    assert.equal(setup.data.admin.role, 'admin');

    // Second setup must be blocked (409)
    const setupAgain = await req('/api/auth/setup', {
      method: 'POST',
      auth: false,
      body: {
        username: 'hacker',
        full_name: 'Hacker',
        password: 'StrongPassword123!',
      },
    });
    assert.equal(setupAgain.status, 409);

    // Wrong password rejected (401)
    const badLogin = await req('/api/auth/login', {
      method: 'POST',
      auth: false,
      body: { username: 'manager@galaxyinn.test', password: 'WrongPassword!', portal: 'admin' },
    });
    assert.equal(badLogin.status, 401);

    // Valid admin login succeeds
    const goodLogin = await req<{ token: string; admin: { role: string } }>('/api/auth/login', {
      method: 'POST',
      auth: false,
      body: {
        username: 'manager@galaxyinn.test',
        password: 'StrongPassword123!',
        portal: 'admin',
      },
    });
    assert.equal(goodLogin.status, 200);
    assert.equal(goodLogin.data.admin.role, 'admin');
    adminToken = goodLogin.data.token;

    // 4. Admin creates a Cashier account; test Cashier portal & RBAC
    const createCashier = await req<{ cashier: { id: number; email: string; role: string } }>(
      '/api/cashiers',
      {
        method: 'POST',
        body: {
          full_name: 'Mary Wanjiku',
          email: 'mary@galaxyinn.test',
          password: 'cashier123',
        },
      },
    );
    assert.equal(createCashier.status, 201);
    assert.equal(createCashier.data.cashier.role, 'cashier');

    // Cashier cannot sign in on admin portal
    const cashierWrongPortal = await req('/api/auth/login', {
      method: 'POST',
      auth: false,
      body: {
        username: 'mary@galaxyinn.test',
        password: 'cashier123',
        portal: 'admin',
      },
    });
    assert.equal(cashierWrongPortal.status, 403);

    // Cashier signs in on cashier portal
    const cashierLogin = await req<{ token: string; admin: { role: string } }>('/api/auth/login', {
      method: 'POST',
      auth: false,
      body: {
        username: 'mary@galaxyinn.test',
        password: 'cashier123',
        portal: 'cashier',
      },
    });
    assert.equal(cashierLogin.status, 200);
    assert.equal(cashierLogin.data.admin.role, 'cashier');
    cashierToken = cashierLogin.data.token;

    // Cashier blocked from Admin-only routes (403)
    const cashierBlockedProd = await req('/api/products', {
      method: 'POST',
      tokenOverride: cashierToken,
      body: { name: 'Unauthorized Drink', buying_price: 100, selling_price: 200 },
    });
    assert.equal(cashierBlockedProd.status, 403);

    const cashierBlockedCashiers = await req('/api/cashiers', {
      tokenOverride: cashierToken,
    });
    assert.equal(cashierBlockedCashiers.status, 403);

    // 5. Categories (Beer, Wine, Gin, Whiskey) & Bottle + Shot inventory math + image_url
    const catWhiskey = await req<{ category: { id: number } }>('/api/categories', {
      method: 'POST',
      body: { name: 'Whiskey', description: 'Single malts & blended whiskey' },
    });
    assert.equal(catWhiskey.status, 201);

    const catBeer = await req<{ category: { id: number } }>('/api/categories', {
      method: 'POST',
      body: { name: 'Beer', description: 'Chilled beers & lagers' },
    });
    assert.equal(catBeer.status, 201);

    const whiskeyImg = '/src/assets/images/product_whiskey_single_malt_1797717128863.jpg';
    const bottleProd = await req<{
      product: {
        id: number;
        stock_quantity: number;
        available_shots: number;
        available_bottles: number;
        image_url: string | null;
      };
    }>('/api/products', {
      method: 'POST',
      body: {
        sku: 'WHK-750',
        name: 'Reserve Whiskey 750ml',
        category_id: catWhiskey.data.category.id,
        image_url: whiskeyImg,
        is_bottle: true,
        bottle_volume_ml: 750,
        shot_volume_ml: 30,
        buying_price: 2000,
        selling_price: 3500,
        selling_price_shot: 200,
        initial_stock_units: 2, // 2 bottles = 1500ml = 50 shots
        min_stock_units: 1,
      },
    });
    assert.equal(bottleProd.status, 201);
    assert.equal(bottleProd.data.product.stock_quantity, 1500);
    assert.equal(bottleProd.data.product.available_shots, 50);
    assert.equal(bottleProd.data.product.available_bottles, 2);
    assert.equal(bottleProd.data.product.image_url, whiskeyImg);

    const beerProd = await req<{ product: { id: number } }>('/api/products', {
      method: 'POST',
      body: {
        sku: 'BER-500',
        name: 'Tusker Lager 500ml',
        category_id: catBeer.data.category.id,
        is_bottle: false,
        unit_name: 'bottle',
        buying_price: 180,
        selling_price: 350,
        initial_stock_units: 24,
        min_stock_units: 6,
      },
    });
    assert.equal(beerProd.status, 201);

    const prodId = bottleProd.data.product.id;
    const beerId = beerProd.data.product.id;

    // 6. Open cash session in unified drawer (1000 opening)
    const openCash = await req('/api/cash/1/open', {
      method: 'POST',
      body: { opening_balance: 1000, notes: 'Morning shift' },
    });
    assert.equal(openCash.status, 201);

    // 7. Cashier completes POS sale: 1 shot (30ml) + 1 bottle (750ml) = 3700 using Cash + M-Pesa split; discount ignored
    const cardRejected = await req('/api/sales', {
      method: 'POST',
      tokenOverride: cashierToken,
      body: {
        items: [{ product_id: beerId, unit_type: 'unit', quantity: 1 }],
        payments: [{ payment_method: 'card', amount: 350 }],
      },
    });
    assert.equal(cardRejected.status, 400);

    const saleA = await req<{
      sale: { id: number; total_amount: number; discount_amount: number; receipt_number: string };
    }>('/api/sales', {
      method: 'POST',
      tokenOverride: cashierToken,
      body: {
        idempotency_key: 'test-sale-a-1',
        discount_amount: 500, // must be forced to 0
        items: [
          { product_id: prodId, unit_type: 'shot', quantity: 1 },
          { product_id: prodId, unit_type: 'bottle', quantity: 1 },
        ],
        payments: [
          { payment_method: 'cash', amount: 1700 },
          { payment_method: 'mpesa', amount: 2000, reference_code: 'MPX123' },
        ],
      },
    });
    assert.equal(saleA.status, 201);
    assert.equal(saleA.data.sale.discount_amount, 0);
    assert.equal(saleA.data.sale.total_amount, 3700);

    // Duplicate idempotency key returns same sale without double-deducting stock
    const dupSaleA = await req<{ sale: { id: number } }>('/api/sales', {
      method: 'POST',
      tokenOverride: cashierToken,
      body: {
        idempotency_key: 'test-sale-a-1',
        items: [{ product_id: prodId, unit_type: 'shot', quantity: 1 }],
        payments: [{ payment_method: 'cash', amount: 200 }],
      },
    });
    assert.equal(dupSaleA.status, 201);
    assert.equal(dupSaleA.data.sale.id, saleA.data.sale.id);

    // Check remaining whiskey stock = 720ml (24 shots)
    const prodsAfter = await req<{
      products: Array<{ id: number; stock_quantity: number; available_shots: number }>;
    }>('/api/products', { tokenOverride: cashierToken });
    const updatedProd = prodsAfter.data.products.find((p) => p.id === prodId)!;
    assert.equal(updatedProd.stock_quantity, 720);
    assert.equal(updatedProd.available_shots, 24);

    // Attempt to sell 1 full bottle (750ml > 720ml) -> MUST FAIL and roll back
    const overSell = await req('/api/sales', {
      method: 'POST',
      tokenOverride: cashierToken,
      body: {
        items: [{ product_id: prodId, unit_type: 'bottle', quantity: 1 }],
        payments: [{ payment_method: 'cash', amount: 3500 }],
      },
    });
    assert.equal(overSell.status, 400);

    // 8. Admin records cash expense (300) and cash movements
    const expRes = await req('/api/expenses', {
      method: 'POST',
      body: {
        category_name: 'Cleaning',
        description: 'Bar detergent',
        amount: 300,
        expense_date: new Date().toISOString().slice(0, 10),
        payment_method: 'cash',
        responsible_person: 'Galaxy Manager',
      },
    });
    assert.equal(expRes.status, 201);

    // 9. Verify unified dashboard math
    const dash = await req<{ summary: { totalRevenue: number; totalExpenses: number } }>(
      '/api/dashboard?scope=A',
    );
    assert.equal(dash.data.summary.totalRevenue, 3700);
    assert.equal(dash.data.summary.totalExpenses, 300);

    // 10. Waiter issue, return, pay-items (one by one), settle-all (all at once)
    const waiterRes = await req<{ waiter: { id: number } }>('/api/waiters', {
      method: 'POST',
      body: { name: 'Peter Kamau', code: 'W-01', phone: '0700000001' },
    });
    assert.equal(waiterRes.status, 201);
    const waiterId = waiterRes.data.waiter.id;

    // Cashier issues 4 Tusker beers (4 * 350 = 1400) to waiter
    const woRes = await req<{
      order: { id: number; total_amount: number; items: Array<{ id: number }> };
    }>('/api/waiter-orders', {
      method: 'POST',
      tokenOverride: cashierToken,
      body: {
        waiter_id: waiterId,
        table_label: 'Table 2',
        items: [{ product_id: beerId, unit_type: 'unit', quantity: 4 }],
      },
    });
    assert.equal(woRes.status, 201);
    assert.equal(woRes.data.order.total_amount, 1400);
    const itemId = woRes.data.order.items[0].id;

    // Return 1 unopened beer -> total drops to 1050 (3 left unpaid)
    const retRes = await req<{ order: { total_amount: number; balance_due: number } }>(
      `/api/waiter-orders/${woRes.data.order.id}/return`,
      {
        method: 'POST',
        tokenOverride: cashierToken,
        body: {
          returns: [{ waiter_order_item_id: itemId, quantity_returned: 1 }],
        },
      },
    );
    assert.equal(retRes.status, 200);
    assert.equal(retRes.data.order.total_amount, 1050);
    assert.equal(retRes.data.order.balance_due, 1050);

    // Waiter pays 1 beer back via Cash (350) -> 2 beers left (700)
    const payOneRes = await req<{ total_paid: number }>(
      '/api/waiter-orders/pay-items',
      {
        method: 'POST',
        tokenOverride: cashierToken,
        body: {
          waiter_id: waiterId,
          items: [{ waiter_order_item_id: itemId, quantity: 1 }],
          payments: [{ payment_method: 'cash', amount: 350 }],
          notes: 'Paid 1 beer',
        },
      },
    );
    assert.equal(payOneRes.status, 200);
    assert.equal(payOneRes.data.total_paid, 350);

    // Waiter settles remaining 2 beers (700) all at once via Cash (200) + M-Pesa (500)
    const settleAllRes = await req<{ total_settled: number }>(
      `/api/waiters/${waiterId}/settle-all`,
      {
        method: 'POST',
        tokenOverride: cashierToken,
        body: {
          payments: [
            { payment_method: 'cash', amount: 200 },
            { payment_method: 'mpesa', amount: 500, reference_code: 'MPX-WAITER-1' },
          ],
          notes: 'Full waiter clearance',
        },
      },
    );
    assert.equal(settleAllRes.status, 200);
    assert.equal(settleAllRes.data.total_settled, 700);

    // Verify waiter tab is fully settled
    const woCheck = await req<{ orders: Array<{ id: number; status: string; balance_due: number }> }>(
      `/api/waiter-orders?waiterId=${waiterId}`,
      { tokenOverride: cashierToken },
    );
    assert.equal(woCheck.data.orders[0].status, 'settled');
    assert.equal(woCheck.data.orders[0].balance_due, 0);

    // 11. Cash reconciliation math in drawer 1:
    // Opening (1000) + POS Cash Sale (1700) + Waiter Cash (350 + 200 = 550) - Cash Expense (300) + Deposit (500) - Withdrawal (200) = 3250
    await req('/api/cash/1/movement', {
      method: 'POST',
      body: { movement_type: 'deposit', amount: 500, description: 'Extra float' },
    });
    await req('/api/cash/1/movement', {
      method: 'POST',
      body: { movement_type: 'withdrawal', amount: 200, description: 'Safe drop' },
    });

    const closeRes = await req<{
      reconciliation: { expected_cash: number; actual_cash: number; difference: number };
    }>('/api/cash/1/close', {
      method: 'POST',
      body: { actual_cash: 3200, notes: 'Short by 50' },
    });
    assert.equal(closeRes.status, 200);
    assert.equal(closeRes.data.reconciliation.expected_cash, 3250);
    assert.equal(closeRes.data.reconciliation.actual_cash, 3200);
    assert.equal(closeRes.data.reconciliation.difference, -50);

    // 12. Reports & CSV export
    const plRep = await req<{ report: { title: string; rows: unknown[] } }>(
      '/api/reports/profit_and_loss?scope=A',
    );
    assert.equal(plRep.status, 200);
    assert.ok(plRep.data.report.rows.length > 0);

    // 13. Two-Business Product Ownership (Admin 1 vs Admin 2) in a single POS cart
    const catGin = await req<{ category: { id: number } }>('/api/categories', {
      method: 'POST',
      body: { name: 'Gin', description: 'Botanical dry gins' },
    });
    assert.equal(catGin.status, 201);

    const ginProd = await req<{
      product: { id: number; division_id: number; division_name: string };
    }>('/api/products', {
      method: 'POST',
      body: {
        sku: 'GIN-750',
        name: 'Botanical Dry Gin 750ml',
        category_id: catGin.data.category.id,
        division_id: 2,
        is_bottle: false,
        unit_name: 'bottle',
        buying_price: 1200,
        selling_price: 2000,
        initial_stock_units: 5,
        min_stock_units: 2,
      },
    });
    assert.equal(ginProd.status, 201);
    assert.equal(ginProd.data.product.division_id, 2);
    assert.equal(ginProd.data.product.division_name, 'Admin 2');
    const ginId = ginProd.data.product.id;

    // Record an Admin 2 expense (250 via M-Pesa)
    const expBRes = await req('/api/expenses', {
      method: 'POST',
      body: {
        division_id: 2,
        category_name: 'Marketing',
        description: 'Gin display stand',
        amount: 250,
        expense_date: new Date().toISOString().slice(0, 10),
        payment_method: 'mpesa',
        responsible_person: 'Galaxy Manager',
      },
    });
    assert.equal(expBRes.status, 201);

    // Single POS sale mixing Admin 1 beer (1 * 350, cost 180) + Admin 2 gin (1 * 2000, cost 1200)
    const mixedSale = await req<{ sale: { id: number; total_amount: number } }>('/api/sales', {
      method: 'POST',
      tokenOverride: cashierToken,
      body: {
        idempotency_key: 'test-mixed-owner-sale-1',
        items: [
          { product_id: beerId, unit_type: 'unit', quantity: 1 },
          { product_id: ginId, unit_type: 'unit', quantity: 1 },
        ],
        payments: [{ payment_method: 'mpesa', amount: 2350, reference_code: 'MPX-MIX-1' }],
      },
    });
    assert.equal(mixedSale.status, 201);
    assert.equal(mixedSale.data.sale.total_amount, 2350);

    const [dashA, dashB, dashAll] = await Promise.all([
      req<{
        summary: {
          totalRevenue: number;
          totalCogs: number;
          totalExpenses: number;
          netProfit: number;
          inventoryValue: number;
        };
      }>('/api/dashboard?scope=A'),
      req<{
        summary: {
          totalRevenue: number;
          totalCogs: number;
          totalExpenses: number;
          netProfit: number;
          inventoryValue: number;
        };
      }>('/api/dashboard?scope=B'),
      req<{
        summary: {
          totalRevenue: number;
          totalCogs: number;
          totalExpenses: number;
          netProfit: number;
          inventoryValue: number;
        };
      }>('/api/dashboard?scope=CONSOLIDATED'),
    ]);

    assert.equal(dashA.status, 200);
    assert.equal(dashB.status, 200);
    assert.equal(dashAll.status, 200);

    // Admin 1 revenue: 3700 (whiskey) + 1050 (waiter beers) + 350 (mixed beer) = 5100
    assert.equal(dashA.data.summary.totalRevenue, 5100);
    assert.equal(dashA.data.summary.totalExpenses, 300);

    // Admin 2 revenue: 2000 (mixed gin), COGS: 1200, Expense: 250, Net Profit: 550
    assert.equal(dashB.data.summary.totalRevenue, 2000);
    assert.equal(dashB.data.summary.totalCogs, 1200);
    assert.equal(dashB.data.summary.totalExpenses, 250);
    assert.equal(dashB.data.summary.netProfit, 550);

    // Combined === Admin 1 + Admin 2 across all metrics
    assert.equal(
      dashAll.data.summary.totalRevenue,
      dashA.data.summary.totalRevenue + dashB.data.summary.totalRevenue,
    );
    assert.equal(
      dashAll.data.summary.totalCogs,
      dashA.data.summary.totalCogs + dashB.data.summary.totalCogs,
    );
    assert.equal(
      dashAll.data.summary.totalExpenses,
      dashA.data.summary.totalExpenses + dashB.data.summary.totalExpenses,
    );
    assert.equal(
      dashAll.data.summary.netProfit,
      dashA.data.summary.netProfit + dashB.data.summary.netProfit,
    );
    assert.equal(
      dashAll.data.summary.inventoryValue,
      dashA.data.summary.inventoryValue + dashB.data.summary.inventoryValue,
    );

    const plRepB = await req<{ report: { title: string; rows: unknown[] } }>(
      '/api/reports/profit_and_loss?scope=B',
    );
    assert.equal(plRepB.status, 200);
    assert.ok(plRepB.data.report.rows.length > 0);

    console.log('ALL GALAXY INN POS INTEGRATION TESTS PASSED!');
  } finally {
    server.close();
  }
  process.exit(0);
}

run().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
