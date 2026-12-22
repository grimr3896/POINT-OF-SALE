import type {
  AdminSession,
  Administrator,
  AuditLog,
  BusinessDivision,
  CashMovement,
  CashSession,
  Category,
  DivisionCode,
  Expense,
  ExpenseCategory,
  FinancialAdjustment,
  InventoryMovement,
  PaymentMethod,
  PaymentRecord,
  Product,
  ProductUnit,
  Purchase,
  PurchaseItem,
  Reconciliation,
  Refund,
  RefundItem,
  Sale,
  SaleItem,
  StaffMember,
  Supplier,
  SupplierPayment,
  SystemSettings,
  UserRole,
  Waiter,
  WaiterCollection,
  WaiterOrder,
  WaiterOrderItem,
} from '../types/pos.ts';

export interface DbHealthInfo {
  engine: 'postgresql' | 'memory-preview';
  connected: boolean;
  message: string;
}

export interface StoreSnapshot {
  administrators: Administrator[];
  adminSessions: AdminSession[];
  divisions: BusinessDivision[];
  settings: SystemSettings;
  categories: Category[];
  suppliers: Supplier[];
  products: Product[];
  productUnits: ProductUnit[];
  purchases: Purchase[];
  purchaseItems: PurchaseItem[];
  supplierPayments: SupplierPayment[];
  inventoryMovements: InventoryMovement[];
  staff: StaffMember[];
  waiters: Waiter[];
  sales: Sale[];
  saleItems: SaleItem[];
  payments: PaymentRecord[];
  refunds: Refund[];
  refundItems: RefundItem[];
  waiterOrders: WaiterOrder[];
  waiterOrderItems: WaiterOrderItem[];
  waiterCollections: WaiterCollection[];
  expenseCategories: ExpenseCategory[];
  expenses: Expense[];
  cashSessions: CashSession[];
  cashMovements: CashMovement[];
  reconciliations: Reconciliation[];
  financialAdjustments: FinancialAdjustment[];
  auditLogs: AuditLog[];
}

export interface DbTransaction {
  // Auth & Users (Admin + Cashier accounts)
  countAdministrators(): Promise<number>;
  listUsers(): Promise<Administrator[]>;
  getAdministratorByUsername(username: string): Promise<Administrator | null>;
  getAdministratorById(id: number): Promise<Administrator | null>;
  createAdministrator(input: {
    username: string;
    full_name: string;
    email: string;
    role?: UserRole;
    password_hash: string;
  }): Promise<Administrator>;
  updateUser(
    id: number,
    input: Partial<{
      full_name: string;
      email: string;
      active: boolean;
      password_hash: string;
    }>,
  ): Promise<Administrator>;
  updateAdministratorLogin(id: number): Promise<void>;
  updateAdministratorPassword(id: number, password_hash: string): Promise<void>;
  createSession(input: {
    administrator_id: number;
    token_hash: string;
    expires_at: string;
  }): Promise<AdminSession>;
  getSessionByTokenHash(token_hash: string): Promise<AdminSession | null>;
  deleteSessionByTokenHash(token_hash: string): Promise<void>;
  deleteSessionsByAdmin(administrator_id: number): Promise<void>;

  // Divisions & Settings
  listDivisions(): Promise<BusinessDivision[]>;
  getDivisionById(id: number): Promise<BusinessDivision | null>;
  getDivisionByCode(code: DivisionCode): Promise<BusinessDivision | null>;
  updateDivision(
    id: number,
    input: { name: string; description: string },
  ): Promise<BusinessDivision>;
  getSettings(): Promise<SystemSettings>;
  updateSettings(input: Partial<Omit<SystemSettings, 'id' | 'updated_at'>>): Promise<SystemSettings>;

  // Categories
  listCategories(): Promise<Category[]>;
  createCategory(input: { name: string; description: string }): Promise<Category>;
  updateCategory(
    id: number,
    input: { name: string; description: string; active: boolean },
  ): Promise<Category>;

  // Suppliers
  listSuppliers(): Promise<Supplier[]>;
  getSupplierById(id: number): Promise<Supplier | null>;
  createSupplier(input: Omit<Supplier, 'id' | 'active' | 'created_at'>): Promise<Supplier>;
  updateSupplier(
    id: number,
    input: Partial<Omit<Supplier, 'id' | 'created_at'>>,
  ): Promise<Supplier>;

  // Products & Inventory
  listProducts(includeInactive?: boolean): Promise<Product[]>;
  getProductById(id: number, lock?: boolean): Promise<Product | null>;
  createProduct(input: {
    sku: string;
    name: string;
    image_url: string;
    category_id: number | null;
    supplier_id: number | null;
    division_id: number | null;
    is_bottle: boolean;
    unit_name: string;
    bottle_volume_ml: number;
    shot_volume_ml: number;
    buying_price: number;
    selling_price: number;
    selling_price_shot: number;
    stock_quantity: number;
    min_stock_level: number;
  }): Promise<Product>;
  updateProduct(
    id: number,
    input: Partial<Omit<Product, 'id' | 'created_at' | 'updated_at'>>,
  ): Promise<Product>;
  updateProductStock(id: number, newStockQuantity: number): Promise<void>;
  deleteProduct(id: number): Promise<void>;
  upsertProductUnits(
    productId: number,
    units: Array<{
      unit_type: 'unit' | 'bottle' | 'shot';
      unit_label: string;
      base_quantity: number;
      selling_price: number;
      active: boolean;
    }>,
  ): Promise<void>;
  listInventoryMovements(filters?: {
    productId?: number;
    divisionId?: number;
    from?: string;
    to?: string;
  }): Promise<InventoryMovement[]>;
  insertInventoryMovement(
    input: Omit<InventoryMovement, 'id' | 'created_at' | 'product_name'>,
  ): Promise<InventoryMovement>;

  // Purchases
  listPurchases(filters?: { divisionId?: number; from?: string; to?: string }): Promise<Purchase[]>;
  getPurchaseById(id: number, lock?: boolean): Promise<Purchase | null>;
  insertPurchase(
    input: Omit<Purchase, 'id' | 'created_at' | 'division_name' | 'supplier_name' | 'items'>,
    items: Array<Omit<PurchaseItem, 'id' | 'purchase_id'>>,
  ): Promise<Purchase>;
  updatePurchasePayment(
    id: number,
    amountPaid: number,
    balanceDue: number,
    paymentStatus: 'paid' | 'partial' | 'unpaid',
  ): Promise<Purchase>;
  listSupplierPayments(filters?: { divisionId?: number }): Promise<SupplierPayment[]>;
  insertSupplierPayment(
    input: Omit<SupplierPayment, 'id' | 'paid_at'>,
  ): Promise<SupplierPayment>;

  // Sales, Payments, Refunds, Adjustments
  listSales(filters?: { divisionId?: number; from?: string; to?: string }): Promise<Sale[]>;
  getSaleById(id: number, lock?: boolean): Promise<Sale | null>;
  getSaleByIdempotencyKey(key: string): Promise<Sale | null>;
  insertSale(
    sale: Omit<Sale, 'id' | 'created_at' | 'division_code' | 'division_name' | 'waiter_name' | 'items' | 'payments' | 'refunds'>,
    items: Array<Omit<SaleItem, 'id' | 'sale_id'>>,
    payments: Array<Omit<PaymentRecord, 'id' | 'sale_id' | 'created_at'>>,
  ): Promise<Sale>;
  updateSaleAfterRefund(
    saleId: number,
    status: Sale['status'],
    itemUpdates: Array<{ saleItemId: number; refundedQty: number }>,
  ): Promise<void>;
  updateSaleAdjustment(
    saleId: number,
    newTotalAmount: number,
    newAmountPaid: number,
    newBalanceDue: number,
    paymentStatus: Sale['payment_status'],
    status: Sale['status'],
  ): Promise<void>;
  insertPayment(input: Omit<PaymentRecord, 'id' | 'created_at'>): Promise<PaymentRecord>;
  listPayments(filters?: { divisionId?: number; from?: string; to?: string }): Promise<PaymentRecord[]>;
  insertRefund(
    refund: Omit<Refund, 'id' | 'created_at' | 'items'>,
    items: Array<Omit<RefundItem, 'id' | 'refund_id' | 'product_name'>>,
  ): Promise<Refund>;
  listRefunds(filters?: { divisionId?: number; from?: string; to?: string }): Promise<Refund[]>;
  insertFinancialAdjustment(
    input: Omit<FinancialAdjustment, 'id' | 'created_at'>,
  ): Promise<FinancialAdjustment>;

  // Staff & Waiters
  listStaff(): Promise<StaffMember[]>;
  createStaff(input: Omit<StaffMember, 'id' | 'active' | 'created_at'>): Promise<StaffMember>;
  updateStaff(id: number, input: Partial<Omit<StaffMember, 'id' | 'created_at'>>): Promise<StaffMember>;
  listWaiters(): Promise<Waiter[]>;
  getWaiterById(id: number): Promise<Waiter | null>;
  createWaiter(input: Omit<Waiter, 'id' | 'active' | 'created_at'>): Promise<Waiter>;
  updateWaiter(id: number, input: Partial<Omit<Waiter, 'id' | 'created_at'>>): Promise<Waiter>;
  listWaiterOrders(filters?: { divisionId?: number; waiterId?: number; from?: string; to?: string }): Promise<WaiterOrder[]>;
  getWaiterOrderById(id: number, lock?: boolean): Promise<WaiterOrder | null>;
  insertWaiterOrder(
    order: Omit<WaiterOrder, 'id' | 'created_at' | 'division_name' | 'waiter_name' | 'items' | 'collections'>,
    items: Array<Omit<WaiterOrderItem, 'id' | 'waiter_order_id'>>,
  ): Promise<WaiterOrder>;
  updateWaiterOrderItemReturn(
    itemId: number,
    qtyReturned: number,
    qtySold: number,
    lineTotal: number,
  ): Promise<void>;
  updateWaiterOrderItemPaid(itemId: number, qtyPaid: number): Promise<void>;
  updateWaiterOrderTotals(
    orderId: number,
    totalAmount: number,
    amountCollected: number,
    balanceDue: number,
    status: WaiterOrder['status'],
  ): Promise<void>;
  insertWaiterCollection(
    input: Omit<WaiterCollection, 'id' | 'collected_at'>,
  ): Promise<WaiterCollection>;

  // Expenses
  listExpenseCategories(): Promise<ExpenseCategory[]>;
  createExpenseCategory(input: { name: string; description: string }): Promise<ExpenseCategory>;
  listExpenses(filters?: { divisionId?: number; from?: string; to?: string }): Promise<Expense[]>;
  getExpenseById(id: number): Promise<Expense | null>;
  insertExpense(input: Omit<Expense, 'id' | 'created_at' | 'division_name'>): Promise<Expense>;

  // Cash & Reconciliations
  getOpenCashSession(divisionId: number, lock?: boolean): Promise<CashSession | null>;
  listCashSessions(divisionId?: number): Promise<CashSession[]>;
  getCashSessionById(id: number): Promise<CashSession | null>;
  insertCashSession(
    input: Omit<CashSession, 'id' | 'opened_at' | 'division_name'>,
  ): Promise<CashSession>;
  closeCashSession(
    sessionId: number,
    input: {
      expected_closing: number;
      actual_closing: number;
      variance: number;
      closed_by: string;
      notes: string;
    },
  ): Promise<CashSession>;
  listCashMovements(filters?: {
    divisionId?: number;
    sessionId?: number;
    from?: string;
    to?: string;
  }): Promise<CashMovement[]>;
  insertCashMovement(input: Omit<CashMovement, 'id' | 'created_at'>): Promise<CashMovement>;
  listReconciliations(filters?: { divisionId?: number; from?: string; to?: string }): Promise<Reconciliation[]>;
  insertReconciliation(
    input: Omit<Reconciliation, 'id' | 'created_at' | 'reconciliation_date' | 'division_name'>,
  ): Promise<Reconciliation>;

  // Audit Logs
  insertAuditLog(input: Omit<AuditLog, 'id' | 'created_at'>): Promise<AuditLog>;
  listAuditLogs(filters?: { divisionId?: number; limit?: number }): Promise<AuditLog[]>;
}

export interface DataStore {
  init(): Promise<void>;
  healthCheck(): Promise<DbHealthInfo>;
  withTransaction<T>(fn: (tx: DbTransaction) => Promise<T>): Promise<T>;
  read<T>(fn: (tx: DbTransaction) => Promise<T>): Promise<T>;
}

export function computeProductFields(product: Product): Product {
  const isBottle = Boolean(product.is_bottle);
  const stockQty = Number(product.stock_quantity || 0);
  const bottleVol = Number(product.bottle_volume_ml || 0);
  const shotVol = Number(product.shot_volume_ml || 0);
  const buyingPrice = Number(product.buying_price || 0);

  let availableBottles = stockQty;
  let availableShots = 0;
  let costPerBaseUnit = buyingPrice;

  if (isBottle && bottleVol > 0) {
    availableBottles = Math.round((stockQty / bottleVol) * 100) / 100;
    availableShots = shotVol > 0 ? Math.floor(stockQty / shotVol) : 0;
    costPerBaseUnit = buyingPrice / bottleVol;
  }

  return {
    ...product,
    buying_price: Number(product.buying_price),
    selling_price: Number(product.selling_price),
    selling_price_shot: Number(product.selling_price_shot),
    bottle_volume_ml: bottleVol,
    shot_volume_ml: shotVol,
    stock_quantity: stockQty,
    min_stock_level: Number(product.min_stock_level),
    available_bottles: availableBottles,
    available_full_bottles: isBottle && bottleVol > 0 ? Math.floor(stockQty / bottleVol) : availableBottles,
    remaining_open_bottle_ml: isBottle && bottleVol > 0 ? Math.round((stockQty % bottleVol) * 100) / 100 : 0,
    available_shots: availableShots,
    cost_per_base_unit: costPerBaseUnit,
  };
}
