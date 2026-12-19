import { getStore } from '../db/index.ts';
import type { Administrator } from '../types/pos.ts';
import { hashPassword } from '../utils/security.ts';
import {
  closeAndReconcileCashSessionService,
  createExpenseService,
  openCashSessionService,
  recordCashMovementService,
} from './accountingService.ts';
import { createProductService } from './inventoryService.ts';
import { createSaleService } from './posService.ts';
import { createPurchaseService } from './purchasingService.ts';
import { issueWaiterOrderService, payWaiterItemsService } from './waiterService.ts';

const SYSTEM_SEEDER_ADMIN: Administrator = {
  id: 0,
  username: 'system',
  full_name: 'System Seed',
  email: '',
  role: 'admin',
  password_hash: '',
  active: true,
  created_at: new Date().toISOString(),
  last_login_at: null,
};

export interface SeedResult {
  seeded: boolean;
  message: string;
}

const PRODUCT_IMAGES = {
  beer: '/src/assets/images/product_beer_lager_1797717128555.jpg',
  redWine: '/src/assets/images/product_wine_red_1797717128563.jpg',
  whiteWine: '/src/assets/images/product_wine_white_1797717131430.jpg',
  gin: '/src/assets/images/product_gin_botanical_1797717129683.jpg',
  scotch: '/src/assets/images/product_whiskey_single_malt_1797717128863.jpg',
  irish: '/src/assets/images/product_whiskey_irish_1797717130436.jpg',
};

/**
 * Ensures the temporary Admin account (tony@gmail.com / 000000) and default Cashier
 * accounts exist on startup when no admin is present yet.
 */
export async function ensureDefaultAccountsService(): Promise<Administrator | null> {
  const store = getStore();
  const existingAdminCount = await store.read((tx) => tx.countAdministrators());
  if (existingAdminCount > 0) {
    return store.read((tx) => tx.getAdministratorByUsername('tony@gmail.com'));
  }

  const tempAdminPassword = process.env.TEMP_ADMIN_PASSWORD || '000000';
  const defaultCashierPassword = process.env.DEFAULT_CASHIER_PASSWORD || 'cashier123';
  const [adminHash, cashierHash] = await Promise.all([
    hashPassword(tempAdminPassword),
    hashPassword(defaultCashierPassword),
  ]);

  return store.withTransaction(async (tx) => {
    const count = await tx.countAdministrators();
    if (count > 0) {
      return tx.getAdministratorByUsername('tony@gmail.com');
    }

    const admin = await tx.createAdministrator({
      username: 'tony',
      full_name: 'Tony (Admin)',
      email: 'tony@gmail.com',
      role: 'admin',
      password_hash: adminHash,
    });

    const existingUsers = await tx.listUsers();
    if (!existingUsers.some((u) => u.email.toLowerCase() === 'mary@galaxyinn.com')) {
      await tx.createAdministrator({
        username: 'mary',
        full_name: 'Mary Wambui',
        email: 'mary@galaxyinn.com',
        role: 'cashier',
        password_hash: cashierHash,
      });
    }
    if (!existingUsers.some((u) => u.email.toLowerCase() === 'kevin@galaxyinn.com')) {
      await tx.createAdministrator({
        username: 'kevin',
        full_name: 'Kevin Otieno',
        email: 'kevin@galaxyinn.com',
        role: 'cashier',
        password_hash: cashierHash,
      });
    }

    return admin;
  });
}

/**
 * Populates realistic Galaxy Inn POS beverage data, product images, waiters,
 * sales, purchases, expenses, and pending waiter drink tabs.
 * Safe and idempotent: skips if products or sales already exist.
 */
export async function seedSampleDataService(
  actorAdmin?: Administrator,
  ip = '127.0.0.1',
): Promise<SeedResult> {
  const defaultAdmin = await ensureDefaultAccountsService();

  const store = getStore();
  const alreadyHasData = await store.read(async (tx) => {
    const [products, sales, purchases] = await Promise.all([
      tx.listProducts(true),
      tx.listSales(),
      tx.listPurchases(),
    ]);
    return products.length > 0 || sales.length > 0 || purchases.length > 0;
  });

  if (alreadyHasData) {
    return {
      seeded: false,
      message: 'Sample data skipped because business records already exist.',
    };
  }

  const existingAdmin =
    actorAdmin && actorAdmin.id > 0
      ? actorAdmin
      : defaultAdmin && defaultAdmin.id > 0
        ? defaultAdmin
        : null;
  const actor: Administrator = existingAdmin ?? {
    ...SYSTEM_SEEDER_ADMIN,
    id: null as unknown as number,
  };

  // 1. Two Business Owners (Admin 1 & Admin 2), Exact 4 Beverage Categories, Suppliers, Waiters
  const { divAdmin1, divAdmin2, catIds, supIds, waiters } = await store.withTransaction(async (tx) => {
    const divisions = await tx.listDivisions();
    let admin1Div = divisions.find((d) => d.code === 'A') ?? divisions[0];
    let admin2Div = divisions.find((d) => d.code === 'B') ?? divisions[1] ?? admin1Div;

    if (admin1Div && admin1Div.name !== 'Admin 1') {
      admin1Div = await tx.updateDivision(admin1Div.id, {
        name: 'Admin 1',
        description: 'Business 1 Products & Profit Book',
      });
    }
    if (admin2Div && admin2Div.id !== admin1Div?.id && admin2Div.name !== 'Admin 2') {
      admin2Div = await tx.updateDivision(admin2Div.id, {
        name: 'Admin 2',
        description: 'Business 2 Products & Profit Book',
      });
    }

    await tx.updateSettings({
      business_name: 'GALAXY INN',
      business_address: 'Moi Avenue, Nairobi',
      business_phone: '+254 712 345 678',
      currency_code: 'KES',
      currency_symbol: 'KES',
      tax_enabled: false,
      default_tax_rate: 16,
      receipt_footer: 'Thank you for visiting Galaxy Inn. Please drink responsibly.',
    });

    const existingCats = await tx.listCategories();
    const ensureCat = async (name: string, description: string) => {
      const found = existingCats.find((c) => c.name.toLowerCase() === name.toLowerCase());
      return found ?? tx.createCategory({ name, description });
    };

    const cBeer = await ensureCat('Beer', 'Chilled local and imported lagers & ales');
    const cWine = await ensureCat('Wine', 'Red, white, and sparkling wines');
    const cGin = await ensureCat('Gin', 'London dry and botanical gins');
    const cWhiskey = await ensureCat('Whiskey', 'Single malt, blended Scotch, and Irish whiskeys');

    const supBev = await tx.createSupplier({
      name: 'East Africa Beverage Distributors',
      contact_person: 'David Ochieng',
      phone: '+254 720 111 222',
      email: 'orders@eabev.co.ke',
      address: 'Industrial Area, Nairobi',
    });
    const supWine = await tx.createSupplier({
      name: 'Nairobi Wine & Spirits Ltd',
      contact_person: 'Grace Muthoni',
      phone: '+254 722 333 444',
      email: 'supply@nairobiwines.co.ke',
      address: 'Westlands, Nairobi',
    });

    const w1 = await tx.createWaiter({
      name: 'Peter Kamau',
      code: 'W-001',
      phone: '+254 701 100 001',
    });
    const w2 = await tx.createWaiter({
      name: 'Faith Achieng',
      code: 'W-002',
      phone: '+254 701 100 002',
    });
    const w3 = await tx.createWaiter({
      name: 'Brian Kipchoge',
      code: 'W-003',
      phone: '+254 701 100 003',
    });

    return {
      divAdmin1: admin1Div,
      divAdmin2: admin2Div,
      catIds: {
        beer: cBeer.id,
        wine: cWine.id,
        gin: cGin.id,
        whiskey: cWhiskey.id,
      },
      supIds: {
        bev: supBev.id,
        wine: supWine.id,
      },
      waiters: { peter: w1, faith: w2, brian: w3 },
    };
  });

  // 2. Beverage Products with Images split between Admin 1 (Beer & Wine) and Admin 2 (Gin & Whiskey)
  const tusker = await createProductService(
    {
      sku: 'BR-TSK-500',
      name: 'Tusker Lager 500ml',
      image_url: PRODUCT_IMAGES.beer,
      category_id: catIds.beer,
      supplier_id: supIds.bev,
      division_id: divAdmin1.id,
      is_bottle: false,
      unit_name: 'bottle',
      buying_price: 190,
      selling_price: 300,
      initial_stock_units: 48,
      min_stock_units: 12,
    },
    actor,
    ip,
  );

  const whiteCap = await createProductService(
    {
      sku: 'BR-WCP-500',
      name: 'White Cap Lager 500ml',
      image_url: PRODUCT_IMAGES.beer,
      category_id: catIds.beer,
      supplier_id: supIds.bev,
      division_id: divAdmin1.id,
      is_bottle: false,
      unit_name: 'bottle',
      buying_price: 200,
      selling_price: 320,
      initial_stock_units: 8,
      min_stock_units: 12,
    },
    actor,
    ip,
  );

  const heineken = await createProductService(
    {
      sku: 'BR-HNK-330',
      name: 'Heineken Lager 330ml',
      image_url: PRODUCT_IMAGES.beer,
      category_id: catIds.beer,
      supplier_id: supIds.bev,
      division_id: divAdmin1.id,
      is_bottle: false,
      unit_name: 'bottle',
      buying_price: 220,
      selling_price: 380,
      initial_stock_units: 36,
      min_stock_units: 10,
    },
    actor,
    ip,
  );

  const fourCousinsRed = await createProductService(
    {
      sku: 'WN-4CR-750',
      name: '4th Street Sweet Red Wine 750ml',
      image_url: PRODUCT_IMAGES.redWine,
      category_id: catIds.wine,
      supplier_id: supIds.wine,
      division_id: divAdmin1.id,
      is_bottle: true,
      bottle_volume_ml: 750,
      shot_volume_ml: 150, // Glass pour
      buying_price: 950,
      selling_price: 1800,
      selling_price_shot: 420,
      initial_stock_units: 6,
      min_stock_units: 2,
    },
    actor,
    ip,
  );

  const nederburgWhite = await createProductService(
    {
      sku: 'WN-NDW-750',
      name: 'Nederburg Sauvignon Blanc 750ml',
      image_url: PRODUCT_IMAGES.whiteWine,
      category_id: catIds.wine,
      supplier_id: supIds.wine,
      division_id: divAdmin1.id,
      is_bottle: true,
      bottle_volume_ml: 750,
      shot_volume_ml: 150,
      buying_price: 1350,
      selling_price: 2600,
      selling_price_shot: 600,
      initial_stock_units: 5,
      min_stock_units: 2,
    },
    actor,
    ip,
  );

  const gilbeysGin = await createProductService(
    {
      sku: 'GN-GIL-750',
      name: "Gilbey's London Dry Gin 750ml",
      image_url: PRODUCT_IMAGES.gin,
      category_id: catIds.gin,
      supplier_id: supIds.bev,
      division_id: divAdmin2.id,
      is_bottle: true,
      bottle_volume_ml: 750,
      shot_volume_ml: 30,
      buying_price: 1450,
      selling_price: 2500,
      selling_price_shot: 150,
      initial_stock_units: 5,
      min_stock_units: 2,
    },
    actor,
    ip,
  );

  const tanqueray = await createProductService(
    {
      sku: 'GN-TNQ-750',
      name: 'Tanqueray No. Ten Gin 750ml',
      image_url: PRODUCT_IMAGES.gin,
      category_id: catIds.gin,
      supplier_id: supIds.wine,
      division_id: divAdmin2.id,
      is_bottle: true,
      bottle_volume_ml: 750,
      shot_volume_ml: 30,
      buying_price: 3100,
      selling_price: 4900,
      selling_price_shot: 260,
      initial_stock_units: 3,
      min_stock_units: 1,
    },
    actor,
    ip,
  );

  const jwBlack = await createProductService(
    {
      sku: 'WH-JWB-750',
      name: 'Johnnie Walker Black Label 750ml',
      image_url: PRODUCT_IMAGES.scotch,
      category_id: catIds.whiskey,
      supplier_id: supIds.bev,
      division_id: divAdmin2.id,
      is_bottle: true,
      bottle_volume_ml: 750,
      shot_volume_ml: 30,
      buying_price: 3400,
      selling_price: 5400,
      selling_price_shot: 280,
      initial_stock_units: 4,
      min_stock_units: 1,
    },
    actor,
    ip,
  );

  const jameson = await createProductService(
    {
      sku: 'WH-JAM-750',
      name: 'Jameson Irish Whiskey 750ml',
      image_url: PRODUCT_IMAGES.irish,
      category_id: catIds.whiskey,
      supplier_id: supIds.bev,
      division_id: divAdmin2.id,
      is_bottle: true,
      bottle_volume_ml: 750,
      shot_volume_ml: 30,
      buying_price: 2800,
      selling_price: 4500,
      selling_price_shot: 250,
      initial_stock_units: 1,
      min_stock_units: 2,
    },
    actor,
    ip,
  );

  // 3. Purchases for Admin 1 and Admin 2
  await createPurchaseService(
    {
      division_id: divAdmin1.id,
      supplier_id: supIds.bev,
      invoice_reference: 'EABD-2026-084',
      amount_paid: 2280,
      payment_method: 'mpesa',
      notes: 'Admin 1 weekly beer restock',
      items: [{ product_id: tusker.id, quantity_units: 12, unit_cost: 190 }],
    },
    actor,
    ip,
  );

  await createPurchaseService(
    {
      division_id: divAdmin1.id,
      supplier_id: supIds.wine,
      invoice_reference: 'NWS-2026-112',
      amount_paid: 6750,
      payment_method: 'bank_transfer',
      notes: 'Admin 1 wine cellar replenishment',
      items: [{ product_id: nederburgWhite.id, quantity_units: 5, unit_cost: 1350 }],
    },
    actor,
    ip,
  );

  await createPurchaseService(
    {
      division_id: divAdmin2.id,
      supplier_id: supIds.bev,
      invoice_reference: 'EABD-2026-099',
      amount_paid: 4350,
      payment_method: 'mpesa',
      notes: 'Admin 2 spirits restock',
      items: [{ product_id: gilbeysGin.id, quantity_units: 3, unit_cost: 1450 }],
    },
    actor,
    ip,
  );

  // 4. Reconciled prior cash session + active open shift
  await openCashSessionService(divAdmin1.id, 5000, 'Morning shift float', actor, ip);
  await recordCashMovementService(
    divAdmin1.id,
    { movement_type: 'deposit', amount: 1000, description: 'Change coins float top-up' },
    actor,
    ip,
  );
  await createExpenseService(
    {
      division_id: divAdmin1.id,
      category_name: 'Cleaning',
      description: 'Bar glassware detergent & bar towels',
      amount: 1200,
      expense_date: new Date().toISOString().slice(0, 10),
      payment_method: 'cash',
      responsible_person: 'Kevin Otieno',
      reference_code: 'EXP-BAR-01',
    },
    actor,
    ip,
  );
  await closeAndReconcileCashSessionService(
    divAdmin1.id,
    { actual_cash: 4800, notes: 'Balanced shift handover' },
    actor,
    ip,
  );

  await openCashSessionService(divAdmin1.id, 6000, 'Current evening shift', actor, ip);

  // 5. Completed POS Sales (Single cart mixing Admin 1 & Admin 2 items!)
  await createSaleService(
    {
      division_id: divAdmin1.id,
      idempotency_key: 'seed-sale-1',
      notes: 'Counter Cash + M-Pesa Split',
      items: [
        { product_id: jwBlack.id, unit_type: 'shot', quantity: 4 },
        { product_id: tusker.id, unit_type: 'unit', quantity: 4 },
      ],
      payments: [
        { payment_method: 'cash', amount: 1320 },
        { payment_method: 'mpesa', amount: 1000, reference_code: 'UA49K2L81Q' },
      ],
    },
    actor,
    ip,
  );

  await createSaleService(
    {
      division_id: divAdmin1.id,
      idempotency_key: 'seed-sale-2',
      notes: 'VIP Lounge Bottle Service',
      items: [
        { product_id: tanqueray.id, unit_type: 'bottle', quantity: 1 },
        { product_id: fourCousinsRed.id, unit_type: 'shot', quantity: 2 },
      ],
      payments: [{ payment_method: 'mpesa', amount: 5740, reference_code: 'UA49M7P11R' }],
    },
    actor,
    ip,
  );

  // 6. Waiter Drink Tabs (Drinks waiting payment — mixed Admin 1 & Admin 2)
  const peterOrder = await issueWaiterOrderService(
    {
      division_id: divAdmin1.id,
      waiter_id: waiters.peter.id,
      table_label: 'Terrace Table 5',
      notes: 'Evening drinks round',
      items: [
        { product_id: tusker.id, unit_type: 'unit', quantity: 5 },
        { product_id: heineken.id, unit_type: 'unit', quantity: 3 },
        { product_id: jwBlack.id, unit_type: 'shot', quantity: 4 },
      ],
    },
    actor,
    ip,
  );

  // Peter paid back 2 Tusker bottles first
  const peterTusker = peterOrder.items?.find((i) => i.product_id === tusker.id);
  if (peterTusker) {
    await payWaiterItemsService(
      {
        waiter_id: waiters.peter.id,
        items: [{ waiter_order_item_id: peterTusker.id, quantity: 2 }],
        payments: [{ payment_method: 'cash', amount: 600 }],
        notes: 'Paid 2 Tuskers first',
      },
      actor,
      ip,
    );
  }

  await issueWaiterOrderService(
    {
      division_id: divAdmin1.id,
      waiter_id: waiters.faith.id,
      table_label: 'VIP Booth 2',
      notes: 'Wine & Gin service',
      items: [
        { product_id: fourCousinsRed.id, unit_type: 'bottle', quantity: 1 },
        { product_id: gilbeysGin.id, unit_type: 'shot', quantity: 4 },
      ],
    },
    actor,
    ip,
  );

  // 7. Expenses across Admin 1 and Admin 2
  await createExpenseService(
    {
      division_id: divAdmin1.id,
      category_name: 'Repairs',
      description: 'Beer chiller thermostat replacement',
      amount: 2100,
      expense_date: new Date().toISOString().slice(0, 10),
      payment_method: 'mpesa',
      responsible_person: 'Kevin Otieno',
      reference_code: 'MP-REP-12',
    },
    actor,
    ip,
  );

  await createExpenseService(
    {
      division_id: divAdmin2.id,
      category_name: 'Electricity',
      description: 'Spirits display lighting & chiller share',
      amount: 2400,
      expense_date: new Date().toISOString().slice(0, 10),
      payment_method: 'mpesa',
      responsible_person: 'Tony (Admin)',
      reference_code: 'KPLC-8821',
    },
    actor,
    ip,
  );

  return {
    seeded: true,
    message:
      'Galaxy Inn POS sample data loaded (Admin: tony@gmail.com, Cashiers: mary@galaxyinn.com / kevin@galaxyinn.com).',
  };
}
