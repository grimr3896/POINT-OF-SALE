import {
  computeProductFields,
  type DataStore,
  type DbHealthInfo,
  type DbTransaction,
  type StoreSnapshot,
} from './storeTypes.ts';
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

function createInitialSnapshot(): StoreSnapshot {
  const now = new Date().toISOString();
  return {
    administrators: [],
    adminSessions: [],
    divisions: [
      {
        id: 1,
        code: 'A',
        name: 'Admin 1',
        description: 'Business 1 Products & Profit Book',
        active: true,
        updated_at: now,
      },
      {
        id: 2,
        code: 'B',
        name: 'Admin 2',
        description: 'Business 2 Products & Profit Book',
        active: true,
        updated_at: now,
      },
    ],
    settings: {
      id: 1,
      business_name: 'GALAXY INN',
      business_address: '',
      business_phone: '',
      currency_code: 'KES',
      currency_symbol: 'KES',
      tax_enabled: false,
      default_tax_rate: 16,
      receipt_footer:
        'Thank you for visiting Galaxy Inn. Goods once sold are subject to management refund policy.',
      updated_at: now,
    },
    categories: [],
    suppliers: [],
    products: [],
    productUnits: [],
    purchases: [],
    purchaseItems: [],
    supplierPayments: [],
    inventoryMovements: [],
    staff: [],
    waiters: [],
    sales: [],
    saleItems: [],
    payments: [],
    refunds: [],
    refundItems: [],
    waiterOrders: [],
    waiterOrderItems: [],
    waiterCollections: [],
    expenseCategories: [
      { id: 1, name: 'Electricity', description: 'Power & utility bills', active: true },
      { id: 2, name: 'Rent', description: 'Premises lease and rent', active: true },
      { id: 3, name: 'Transport', description: 'Delivery, fuel, and logistics', active: true },
      { id: 4, name: 'Salaries', description: 'Staff wages and allowances', active: true },
      { id: 5, name: 'Repairs', description: 'Equipment and building maintenance', active: true },
      { id: 6, name: 'Cleaning', description: 'Sanitation and cleaning supplies', active: true },
      { id: 7, name: 'Supplies', description: 'Operational consumables', active: true },
      { id: 8, name: 'Miscellaneous', description: 'Other operational expenses', active: true },
    ],
    expenses: [],
    cashSessions: [],
    cashMovements: [],
    reconciliations: [],
    financialAdjustments: [],
    auditLogs: [],
  };
}

class MemoryTx implements DbTransaction {
  private readonly s: StoreSnapshot;
  private readonly nextIdFn: (table: string) => number;

  constructor(s: StoreSnapshot, nextIdFn: (table: string) => number) {
    this.s = s;
    this.nextIdFn = nextIdFn;
  }

  async countAdministrators(): Promise<number> {
    return this.s.administrators.filter((a) => (a.role || 'admin') === 'admin').length;
  }

  async listUsers(): Promise<Administrator[]> {
    return this.s.administrators.map((a) => ({ ...a })).sort((a, b) => a.id - b.id);
  }

  async getAdministratorByUsername(username: string): Promise<Administrator | null> {
    const q = username.trim().toLowerCase();
    const found = this.s.administrators.find(
      (a) => a.username.toLowerCase() === q || (a.email && a.email.toLowerCase() === q),
    );
    return found ? { ...found } : null;
  }

  async getAdministratorById(id: number): Promise<Administrator | null> {
    const found = this.s.administrators.find((a) => a.id === id);
    return found ? { ...found } : null;
  }

  async createAdministrator(input: {
    username: string;
    full_name: string;
    email: string;
    role?: UserRole;
    password_hash: string;
  }): Promise<Administrator> {
    if (
      this.s.administrators.some(
        (a) =>
          a.username.toLowerCase() === input.username.toLowerCase() ||
          (input.email && a.email.toLowerCase() === input.email.toLowerCase()),
      )
    ) {
      throw new Error('An account with that username or email already exists.');
    }
    const admin: Administrator = {
      id: this.nextIdFn('administrators'),
      username: input.username,
      full_name: input.full_name,
      email: input.email,
      role: input.role ?? 'admin',
      password_hash: input.password_hash,
      active: true,
      created_at: new Date().toISOString(),
      last_login_at: null,
    };
    this.s.administrators.push(admin);
    return { ...admin };
  }

  async updateUser(
    id: number,
    input: Partial<{
      full_name: string;
      email: string;
      active: boolean;
      password_hash: string;
    }>,
  ): Promise<Administrator> {
    const user = this.s.administrators.find((a) => a.id === id);
    if (!user) throw new Error('User account not found.');
    Object.assign(user, input);
    return { ...user };
  }

  async updateAdministratorLogin(id: number): Promise<void> {
    const admin = this.s.administrators.find((a) => a.id === id);
    if (admin) admin.last_login_at = new Date().toISOString();
  }

  async updateAdministratorPassword(id: number, password_hash: string): Promise<void> {
    const admin = this.s.administrators.find((a) => a.id === id);
    if (admin) admin.password_hash = password_hash;
  }

  async createSession(input: {
    administrator_id: number;
    token_hash: string;
    expires_at: string;
  }): Promise<AdminSession> {
    const session: AdminSession = {
      id: this.nextIdFn('admin_sessions'),
      administrator_id: input.administrator_id,
      token_hash: input.token_hash,
      expires_at: input.expires_at,
      created_at: new Date().toISOString(),
    };
    this.s.adminSessions.push(session);
    return { ...session };
  }

  async getSessionByTokenHash(token_hash: string): Promise<AdminSession | null> {
    const now = Date.now();
    const found = this.s.adminSessions.find(
      (se) => se.token_hash === token_hash && new Date(se.expires_at).getTime() > now,
    );
    return found ? { ...found } : null;
  }

  async deleteSessionByTokenHash(token_hash: string): Promise<void> {
    this.s.adminSessions = this.s.adminSessions.filter((se) => se.token_hash !== token_hash);
  }

  async deleteSessionsByAdmin(administrator_id: number): Promise<void> {
    this.s.adminSessions = this.s.adminSessions.filter(
      (se) => se.administrator_id !== administrator_id,
    );
  }

  async listDivisions(): Promise<BusinessDivision[]> {
    return [...this.s.divisions].sort((a, b) => a.code.localeCompare(b.code));
  }

  async getDivisionById(id: number): Promise<BusinessDivision | null> {
    return this.s.divisions.find((d) => d.id === id) ?? null;
  }

  async getDivisionByCode(code: DivisionCode): Promise<BusinessDivision | null> {
    return this.s.divisions.find((d) => d.code === code) ?? null;
  }

  async updateDivision(
    id: number,
    input: { name: string; description: string },
  ): Promise<BusinessDivision> {
    const div = this.s.divisions.find((d) => d.id === id);
    if (!div) throw new Error('Division not found.');
    div.name = input.name;
    div.description = input.description;
    div.updated_at = new Date().toISOString();
    return { ...div };
  }

  async getSettings(): Promise<SystemSettings> {
    return { ...this.s.settings };
  }

  async updateSettings(
    input: Partial<Omit<SystemSettings, 'id' | 'updated_at'>>,
  ): Promise<SystemSettings> {
    this.s.settings = {
      ...this.s.settings,
      ...input,
      updated_at: new Date().toISOString(),
    };
    return { ...this.s.settings };
  }

  async listCategories(): Promise<Category[]> {
    return [...this.s.categories].sort((a, b) => a.name.localeCompare(b.name));
  }

  async createCategory(input: { name: string; description: string }): Promise<Category> {
    if (this.s.categories.some((c) => c.name.toLowerCase() === input.name.toLowerCase())) {
      throw new Error('Category already exists.');
    }
    const cat: Category = {
      id: this.nextIdFn('categories'),
      name: input.name,
      description: input.description,
      active: true,
      created_at: new Date().toISOString(),
    };
    this.s.categories.push(cat);
    return { ...cat };
  }

  async updateCategory(
    id: number,
    input: { name: string; description: string; active: boolean },
  ): Promise<Category> {
    const cat = this.s.categories.find((c) => c.id === id);
    if (!cat) throw new Error('Category not found.');
    cat.name = input.name;
    cat.description = input.description;
    cat.active = input.active;
    return { ...cat };
  }

  async listSuppliers(): Promise<Supplier[]> {
    return [...this.s.suppliers].sort((a, b) => a.name.localeCompare(b.name));
  }

  async getSupplierById(id: number): Promise<Supplier | null> {
    return this.s.suppliers.find((su) => su.id === id) ?? null;
  }

  async createSupplier(input: Omit<Supplier, 'id' | 'active' | 'created_at'>): Promise<Supplier> {
    const sup: Supplier = {
      id: this.nextIdFn('suppliers'),
      ...input,
      active: true,
      created_at: new Date().toISOString(),
    };
    this.s.suppliers.push(sup);
    return { ...sup };
  }

  async updateSupplier(
    id: number,
    input: Partial<Omit<Supplier, 'id' | 'created_at'>>,
  ): Promise<Supplier> {
    const sup = this.s.suppliers.find((su) => su.id === id);
    if (!sup) throw new Error('Supplier not found.');
    Object.assign(sup, input);
    return { ...sup };
  }

  private hydrateProduct(p: Product): Product {
    const cat = this.s.categories.find((c) => c.id === p.category_id);
    const sup = this.s.suppliers.find((su) => su.id === p.supplier_id);
    const div = this.s.divisions.find((d) => d.id === (p.division_id ?? 1));
    const units = this.s.productUnits.filter((u) => u.product_id === p.id);
    return computeProductFields({
      ...p,
      category_name: cat?.name,
      supplier_name: sup?.name,
      division_name: div?.name,
      units,
    });
  }

  async listProducts(includeInactive = true): Promise<Product[]> {
    return this.s.products
      .filter((p) => (includeInactive ? true : p.active))
      .map((p) => this.hydrateProduct(p))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async getProductById(id: number): Promise<Product | null> {
    const p = this.s.products.find((pr) => pr.id === id);
    return p ? this.hydrateProduct(p) : null;
  }

  async createProduct(input: {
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
  }): Promise<Product> {
    if (this.s.products.some((p) => p.sku.toLowerCase() === input.sku.toLowerCase())) {
      throw new Error(`SKU "${input.sku}" already exists.`);
    }
    const now = new Date().toISOString();
    const product: Product = {
      id: this.nextIdFn('products'),
      ...input,
      active: true,
      created_at: now,
      updated_at: now,
    };
    this.s.products.push(product);
    return this.hydrateProduct(product);
  }

  async updateProduct(
    id: number,
    input: Partial<Omit<Product, 'id' | 'created_at' | 'updated_at'>>,
  ): Promise<Product> {
    const product = this.s.products.find((p) => p.id === id);
    if (!product) throw new Error('Product not found.');
    if (
      input.sku &&
      this.s.products.some((p) => p.id !== id && p.sku.toLowerCase() === input.sku!.toLowerCase())
    ) {
      throw new Error(`SKU "${input.sku}" already exists.`);
    }
    Object.assign(product, input, { updated_at: new Date().toISOString() });
    return this.hydrateProduct(product);
  }

  async deleteProduct(id: number): Promise<void> {
    const product = this.s.products.find((p) => p.id === id);
    if (!product) throw new Error('Product not found.');
    const hasHistory =
      this.s.saleItems.some((item) => item.product_id === id) ||
      this.s.purchaseItems.some((item) => item.product_id === id) ||
      this.s.refundItems.some((item) => item.product_id === id) ||
      this.s.waiterOrderItems.some((item) => item.product_id === id) ||
      this.s.inventoryMovements.some((movement) => movement.product_id === id);
    if (hasHistory) {
      throw new Error(
        'This product has transaction or inventory history and cannot be permanently deleted. Its historical records must be preserved.',
      );
    }
    this.s.products = this.s.products.filter((p) => p.id !== id);
    this.s.productUnits = this.s.productUnits.filter((unit) => unit.product_id !== id);
  }

  async updateProductStock(id: number, newStockQuantity: number): Promise<void> {
    if (newStockQuantity < 0) {
      throw new Error('Stock cannot become negative.');
    }
    const product = this.s.products.find((p) => p.id === id);
    if (!product) throw new Error('Product not found.');
    product.stock_quantity = newStockQuantity;
    product.updated_at = new Date().toISOString();
  }

  async upsertProductUnits(
    productId: number,
    units: Array<{
      unit_type: 'unit' | 'bottle' | 'shot';
      unit_label: string;
      base_quantity: number;
      selling_price: number;
      active: boolean;
    }>,
  ): Promise<void> {
    this.s.productUnits = this.s.productUnits.filter((u) => u.product_id !== productId);
    for (const u of units) {
      this.s.productUnits.push({
        id: this.nextIdFn('product_units'),
        product_id: productId,
        ...u,
      });
    }
  }

  async listInventoryMovements(filters?: {
    productId?: number;
    divisionId?: number;
    from?: string;
    to?: string;
  }): Promise<InventoryMovement[]> {
    return this.s.inventoryMovements
      .filter((m) => {
        if (filters?.productId && m.product_id !== filters.productId) return false;
        if (filters?.divisionId && m.division_id !== filters.divisionId) return false;
        if (filters?.from && m.created_at < filters.from) return false;
        if (filters?.to && m.created_at > filters.to) return false;
        return true;
      })
      .map((m) => ({
        ...m,
        product_name: this.s.products.find((p) => p.id === m.product_id)?.name ?? '',
      }))
      .sort((a, b) => b.id - a.id)
      .slice(0, 500);
  }

  async insertInventoryMovement(
    input: Omit<InventoryMovement, 'id' | 'created_at' | 'product_name'>,
  ): Promise<InventoryMovement> {
    const mov: InventoryMovement = {
      id: this.nextIdFn('inventory_movements'),
      ...input,
      created_at: new Date().toISOString(),
    };
    this.s.inventoryMovements.push(mov);
    return { ...mov };
  }

  private hydratePurchase(pu: Purchase): Purchase {
    const div = this.s.divisions.find((d) => d.id === pu.division_id);
    const sup = this.s.suppliers.find((su) => su.id === pu.supplier_id);
    const items = this.s.purchaseItems.filter((it) => it.purchase_id === pu.id);
    return {
      ...pu,
      division_name: div?.name,
      supplier_name: sup?.name,
      items,
    };
  }

  async listPurchases(filters?: {
    divisionId?: number;
    from?: string;
    to?: string;
  }): Promise<Purchase[]> {
    return this.s.purchases
      .filter((pu) => {
        if (filters?.divisionId && pu.division_id !== filters.divisionId) return false;
        if (filters?.from && pu.purchased_at < filters.from) return false;
        if (filters?.to && pu.purchased_at > filters.to) return false;
        return true;
      })
      .map((pu) => this.hydratePurchase(pu))
      .sort((a, b) => b.id - a.id);
  }

  async getPurchaseById(id: number): Promise<Purchase | null> {
    const pu = this.s.purchases.find((p) => p.id === id);
    return pu ? this.hydratePurchase(pu) : null;
  }

  async insertPurchase(
    input: Omit<Purchase, 'id' | 'created_at' | 'division_name' | 'supplier_name' | 'items'>,
    items: Array<Omit<PurchaseItem, 'id' | 'purchase_id'>>,
  ): Promise<Purchase> {
    const pu: Purchase = {
      id: this.nextIdFn('purchases'),
      ...input,
      created_at: new Date().toISOString(),
    };
    this.s.purchases.push(pu);
    for (const it of items) {
      this.s.purchaseItems.push({
        id: this.nextIdFn('purchase_items'),
        purchase_id: pu.id,
        ...it,
      });
    }
    return this.hydratePurchase(pu);
  }

  async updatePurchasePayment(
    id: number,
    amountPaid: number,
    balanceDue: number,
    paymentStatus: 'paid' | 'partial' | 'unpaid',
  ): Promise<Purchase> {
    const pu = this.s.purchases.find((p) => p.id === id);
    if (!pu) throw new Error('Purchase not found.');
    pu.amount_paid = amountPaid;
    pu.balance_due = balanceDue;
    pu.payment_status = paymentStatus;
    return this.hydratePurchase(pu);
  }

  async listSupplierPayments(filters?: { divisionId?: number }): Promise<SupplierPayment[]> {
    return this.s.supplierPayments
      .filter((sp) => (filters?.divisionId ? sp.division_id === filters.divisionId : true))
      .sort((a, b) => b.id - a.id);
  }

  async insertSupplierPayment(
    input: Omit<SupplierPayment, 'id' | 'paid_at'>,
  ): Promise<SupplierPayment> {
    const sp: SupplierPayment = {
      id: this.nextIdFn('supplier_payments'),
      ...input,
      paid_at: new Date().toISOString(),
    };
    this.s.supplierPayments.push(sp);
    return { ...sp };
  }

  private hydrateSale(sa: Sale): Sale {
    const div = this.s.divisions.find((d) => d.id === sa.division_id);
    const waiter = sa.waiter_id ? this.s.waiters.find((w) => w.id === sa.waiter_id) : null;
    const items = this.s.saleItems.filter((it) => it.sale_id === sa.id);
    const payments = this.s.payments.filter((p) => p.sale_id === sa.id);
    const refunds = this.s.refunds.filter((rf) => rf.sale_id === sa.id);
    return {
      ...sa,
      division_code: div?.code,
      division_name: div?.name,
      waiter_name: waiter?.name ?? null,
      items,
      payments,
      refunds,
    };
  }

  async listSales(filters?: {
    divisionId?: number;
    from?: string;
    to?: string;
  }): Promise<Sale[]> {
    return this.s.sales
      .filter((sa) => {
        if (filters?.divisionId && sa.division_id !== filters.divisionId) return false;
        if (filters?.from && sa.created_at < filters.from) return false;
        if (filters?.to && sa.created_at > filters.to) return false;
        return true;
      })
      .map((sa) => this.hydrateSale(sa))
      .sort((a, b) => b.id - a.id);
  }

  async getSaleById(id: number): Promise<Sale | null> {
    const sa = this.s.sales.find((s) => s.id === id);
    return sa ? this.hydrateSale(sa) : null;
  }

  async getSaleByIdempotencyKey(key: string): Promise<Sale | null> {
    const sa = this.s.sales.find((s) => s.idempotency_key === key);
    return sa ? this.hydrateSale(sa) : null;
  }

  async insertSale(
    sale: Omit<
      Sale,
      'id' | 'created_at' | 'division_code' | 'division_name' | 'waiter_name' | 'items' | 'payments' | 'refunds'
    >,
    items: Array<Omit<SaleItem, 'id' | 'sale_id'>>,
    payments: Array<Omit<PaymentRecord, 'id' | 'sale_id' | 'created_at'>>,
  ): Promise<Sale> {
    if (sale.idempotency_key && this.s.sales.some((x) => x.idempotency_key === sale.idempotency_key)) {
      throw new Error('Duplicate sale transaction blocked.');
    }
    const now = new Date().toISOString();
    const sa: Sale = {
      id: this.nextIdFn('sales'),
      ...sale,
      created_at: now,
    };
    this.s.sales.push(sa);
    for (const it of items) {
      this.s.saleItems.push({
        id: this.nextIdFn('sale_items'),
        sale_id: sa.id,
        ...it,
      });
    }
    for (const p of payments) {
      this.s.payments.push({
        id: this.nextIdFn('payments'),
        sale_id: sa.id,
        ...p,
        created_at: now,
      });
    }
    return this.hydrateSale(sa);
  }

  async updateSaleAfterRefund(
    saleId: number,
    status: Sale['status'],
    itemUpdates: Array<{ saleItemId: number; refundedQty: number }>,
  ): Promise<void> {
    const sa = this.s.sales.find((s) => s.id === saleId);
    if (!sa) throw new Error('Sale not found.');
    sa.status = status;
    for (const upd of itemUpdates) {
      const it = this.s.saleItems.find((si) => si.id === upd.saleItemId);
      if (it) it.refunded_qty = upd.refundedQty;
    }
  }

  async updateSaleAdjustment(
    saleId: number,
    newTotalAmount: number,
    newAmountPaid: number,
    newBalanceDue: number,
    paymentStatus: Sale['payment_status'],
    status: Sale['status'],
  ): Promise<void> {
    const sa = this.s.sales.find((s) => s.id === saleId);
    if (!sa) throw new Error('Sale not found.');
    sa.total_amount = newTotalAmount;
    sa.amount_paid = newAmountPaid;
    sa.balance_due = newBalanceDue;
    sa.payment_status = paymentStatus;
    sa.status = status;
  }

  async insertPayment(input: Omit<PaymentRecord, 'id' | 'created_at'>): Promise<PaymentRecord> {
    const pay: PaymentRecord = {
      id: this.nextIdFn('payments'),
      ...input,
      created_at: new Date().toISOString(),
    };
    this.s.payments.push(pay);
    return { ...pay };
  }

  async listPayments(filters?: {
    divisionId?: number;
    from?: string;
    to?: string;
  }): Promise<PaymentRecord[]> {
    return this.s.payments
      .filter((p) => {
        if (filters?.divisionId && p.division_id !== filters.divisionId) return false;
        if (filters?.from && p.created_at < filters.from) return false;
        if (filters?.to && p.created_at > filters.to) return false;
        return true;
      })
      .sort((a, b) => b.id - a.id);
  }

  async insertRefund(
    refund: Omit<Refund, 'id' | 'created_at' | 'items'>,
    items: Array<Omit<RefundItem, 'id' | 'refund_id' | 'product_name'>>,
  ): Promise<Refund> {
    const rf: Refund = {
      id: this.nextIdFn('refunds'),
      ...refund,
      created_at: new Date().toISOString(),
    };
    this.s.refunds.push(rf);
    const createdItems: RefundItem[] = [];
    for (const it of items) {
      const ri: RefundItem = {
        id: this.nextIdFn('refund_items'),
        refund_id: rf.id,
        ...it,
      };
      this.s.refundItems.push(ri);
      createdItems.push(ri);
    }
    return { ...rf, items: createdItems };
  }

  async listRefunds(filters?: {
    divisionId?: number;
    from?: string;
    to?: string;
  }): Promise<Refund[]> {
    return this.s.refunds
      .filter((r) => {
        if (filters?.divisionId && r.division_id !== filters.divisionId) return false;
        if (filters?.from && r.created_at < filters.from) return false;
        if (filters?.to && r.created_at > filters.to) return false;
        return true;
      })
      .map((r) => ({
        ...r,
        items: this.s.refundItems.filter((it) => it.refund_id === r.id),
      }))
      .sort((a, b) => b.id - a.id);
  }

  async insertFinancialAdjustment(
    input: Omit<FinancialAdjustment, 'id' | 'created_at'>,
  ): Promise<FinancialAdjustment> {
    const adj: FinancialAdjustment = {
      id: this.nextIdFn('financial_adjustments'),
      ...input,
      created_at: new Date().toISOString(),
    };
    this.s.financialAdjustments.push(adj);
    return { ...adj };
  }

  async listStaff(): Promise<StaffMember[]> {
    return [...this.s.staff].sort((a, b) => a.full_name.localeCompare(b.full_name));
  }

  async createStaff(input: Omit<StaffMember, 'id' | 'active' | 'created_at'>): Promise<StaffMember> {
    const st: StaffMember = {
      id: this.nextIdFn('staff'),
      ...input,
      active: true,
      created_at: new Date().toISOString(),
    };
    this.s.staff.push(st);
    return { ...st };
  }

  async updateStaff(
    id: number,
    input: Partial<Omit<StaffMember, 'id' | 'created_at'>>,
  ): Promise<StaffMember> {
    const st = this.s.staff.find((m) => m.id === id);
    if (!st) throw new Error('Staff member not found.');
    Object.assign(st, input);
    return { ...st };
  }

  async listWaiters(): Promise<Waiter[]> {
    return [...this.s.waiters].sort((a, b) => a.name.localeCompare(b.name));
  }

  async getWaiterById(id: number): Promise<Waiter | null> {
    return this.s.waiters.find((w) => w.id === id) ?? null;
  }

  async createWaiter(input: Omit<Waiter, 'id' | 'active' | 'created_at'>): Promise<Waiter> {
    if (this.s.waiters.some((w) => w.code.toLowerCase() === input.code.toLowerCase())) {
      throw new Error(`Waiter code "${input.code}" already exists.`);
    }
    const w: Waiter = {
      id: this.nextIdFn('waiters'),
      ...input,
      active: true,
      created_at: new Date().toISOString(),
    };
    this.s.waiters.push(w);
    return { ...w };
  }

  async updateWaiter(
    id: number,
    input: Partial<Omit<Waiter, 'id' | 'created_at'>>,
  ): Promise<Waiter> {
    const w = this.s.waiters.find((wt) => wt.id === id);
    if (!w) throw new Error('Waiter not found.');
    Object.assign(w, input);
    return { ...w };
  }

  private hydrateWaiterOrder(wo: WaiterOrder): WaiterOrder {
    const div = this.s.divisions.find((d) => d.id === wo.division_id);
    const waiter = this.s.waiters.find((w) => w.id === wo.waiter_id);
    const items = this.s.waiterOrderItems.filter((it) => it.waiter_order_id === wo.id);
    const collections = this.s.waiterCollections.filter((c) => c.waiter_order_id === wo.id);
    return {
      ...wo,
      division_name: div?.name,
      waiter_name: waiter?.name,
      items,
      collections,
    };
  }

  async listWaiterOrders(filters?: {
    divisionId?: number;
    waiterId?: number;
    from?: string;
    to?: string;
  }): Promise<WaiterOrder[]> {
    return this.s.waiterOrders
      .filter((wo) => {
        if (filters?.divisionId && wo.division_id !== filters.divisionId) return false;
        if (filters?.waiterId && wo.waiter_id !== filters.waiterId) return false;
        if (filters?.from && wo.created_at < filters.from) return false;
        if (filters?.to && wo.created_at > filters.to) return false;
        return true;
      })
      .map((wo) => this.hydrateWaiterOrder(wo))
      .sort((a, b) => b.id - a.id);
  }

  async getWaiterOrderById(id: number): Promise<WaiterOrder | null> {
    const wo = this.s.waiterOrders.find((o) => o.id === id);
    return wo ? this.hydrateWaiterOrder(wo) : null;
  }

  async insertWaiterOrder(
    order: Omit<WaiterOrder, 'id' | 'created_at' | 'division_name' | 'waiter_name' | 'items' | 'collections'>,
    items: Array<Omit<WaiterOrderItem, 'id' | 'waiter_order_id'>>,
  ): Promise<WaiterOrder> {
    const wo: WaiterOrder = {
      id: this.nextIdFn('waiter_orders'),
      ...order,
      created_at: new Date().toISOString(),
    };
    this.s.waiterOrders.push(wo);
    for (const it of items) {
      this.s.waiterOrderItems.push({
        id: this.nextIdFn('waiter_order_items'),
        waiter_order_id: wo.id,
        ...it,
      });
    }
    return this.hydrateWaiterOrder(wo);
  }

  async updateWaiterOrderItemReturn(
    itemId: number,
    qtyReturned: number,
    qtySold: number,
    lineTotal: number,
  ): Promise<void> {
    const it = this.s.waiterOrderItems.find((i) => i.id === itemId);
    if (!it) throw new Error('Waiter order item not found.');
    it.qty_returned = qtyReturned;
    it.qty_sold = qtySold;
    it.line_total = lineTotal;
  }

  async updateWaiterOrderItemPaid(itemId: number, qtyPaid: number): Promise<void> {
    const it = this.s.waiterOrderItems.find((i) => i.id === itemId);
    if (!it) throw new Error('Waiter order item not found.');
    it.qty_paid = qtyPaid;
  }

  async updateWaiterOrderTotals(
    orderId: number,
    totalAmount: number,
    amountCollected: number,
    balanceDue: number,
    status: WaiterOrder['status'],
  ): Promise<void> {
    const wo = this.s.waiterOrders.find((o) => o.id === orderId);
    if (!wo) throw new Error('Waiter order not found.');
    wo.total_amount = totalAmount;
    wo.amount_collected = amountCollected;
    wo.balance_due = balanceDue;
    wo.status = status;
  }

  async insertWaiterCollection(
    input: Omit<WaiterCollection, 'id' | 'collected_at'>,
  ): Promise<WaiterCollection> {
    const wc: WaiterCollection = {
      id: this.nextIdFn('waiter_collections'),
      ...input,
      collected_at: new Date().toISOString(),
    };
    this.s.waiterCollections.push(wc);
    return { ...wc };
  }

  async listExpenseCategories(): Promise<ExpenseCategory[]> {
    return [...this.s.expenseCategories].sort((a, b) => a.name.localeCompare(b.name));
  }

  async createExpenseCategory(input: {
    name: string;
    description: string;
  }): Promise<ExpenseCategory> {
    if (this.s.expenseCategories.some((c) => c.name.toLowerCase() === input.name.toLowerCase())) {
      throw new Error('Expense category already exists.');
    }
    const ec: ExpenseCategory = {
      id: this.nextIdFn('expense_categories'),
      name: input.name,
      description: input.description,
      active: true,
    };
    this.s.expenseCategories.push(ec);
    return { ...ec };
  }

  async listExpenses(filters?: {
    divisionId?: number;
    from?: string;
    to?: string;
  }): Promise<Expense[]> {
    return this.s.expenses
      .filter((e) => {
        if (filters?.divisionId && e.division_id !== filters.divisionId) return false;
        if (filters?.from && e.expense_date < filters.from.slice(0, 10)) return false;
        if (filters?.to && e.expense_date > filters.to.slice(0, 10)) return false;
        return true;
      })
      .map((e) => ({
        ...e,
        division_name: this.s.divisions.find((d) => d.id === e.division_id)?.name,
      }))
      .sort((a, b) => b.id - a.id);
  }

  async getExpenseById(id: number): Promise<Expense | null> {
    const e = this.s.expenses.find((ex) => ex.id === id);
    if (!e) return null;
    return {
      ...e,
      division_name: this.s.divisions.find((d) => d.id === e.division_id)?.name,
    };
  }

  async insertExpense(
    input: Omit<Expense, 'id' | 'created_at' | 'division_name'>,
  ): Promise<Expense> {
    const ex: Expense = {
      id: this.nextIdFn('expenses'),
      ...input,
      created_at: new Date().toISOString(),
    };
    this.s.expenses.push(ex);
    return {
      ...ex,
      division_name: this.s.divisions.find((d) => d.id === ex.division_id)?.name,
    };
  }

  async getOpenCashSession(divisionId: number): Promise<CashSession | null> {
    const cs = this.s.cashSessions.find(
      (c) => c.division_id === divisionId && c.status === 'open',
    );
    if (!cs) return null;
    return {
      ...cs,
      division_name: this.s.divisions.find((d) => d.id === cs.division_id)?.name,
    };
  }

  async listCashSessions(divisionId?: number): Promise<CashSession[]> {
    return this.s.cashSessions
      .filter((c) => (divisionId ? c.division_id === divisionId : true))
      .map((c) => ({
        ...c,
        division_name: this.s.divisions.find((d) => d.id === c.division_id)?.name,
      }))
      .sort((a, b) => b.id - a.id);
  }

  async getCashSessionById(id: number): Promise<CashSession | null> {
    const cs = this.s.cashSessions.find((c) => c.id === id);
    if (!cs) return null;
    return {
      ...cs,
      division_name: this.s.divisions.find((d) => d.id === cs.division_id)?.name,
    };
  }

  async insertCashSession(
    input: Omit<CashSession, 'id' | 'opened_at' | 'division_name'>,
  ): Promise<CashSession> {
    const cs: CashSession = {
      id: this.nextIdFn('cash_sessions'),
      ...input,
      opened_at: new Date().toISOString(),
    };
    this.s.cashSessions.push(cs);
    return {
      ...cs,
      division_name: this.s.divisions.find((d) => d.id === cs.division_id)?.name,
    };
  }

  async closeCashSession(
    sessionId: number,
    input: {
      expected_closing: number;
      actual_closing: number;
      variance: number;
      closed_by: string;
      notes: string;
    },
  ): Promise<CashSession> {
    const cs = this.s.cashSessions.find((c) => c.id === sessionId);
    if (!cs) throw new Error('Cash session not found.');
    cs.expected_closing = input.expected_closing;
    cs.actual_closing = input.actual_closing;
    cs.variance = input.variance;
    cs.closed_by = input.closed_by;
    cs.notes = input.notes;
    cs.status = 'closed';
    cs.closed_at = new Date().toISOString();
    return {
      ...cs,
      division_name: this.s.divisions.find((d) => d.id === cs.division_id)?.name,
    };
  }

  async listCashMovements(filters?: {
    divisionId?: number;
    sessionId?: number;
    from?: string;
    to?: string;
  }): Promise<CashMovement[]> {
    return this.s.cashMovements
      .filter((m) => {
        if (filters?.divisionId && m.division_id !== filters.divisionId) return false;
        if (filters?.sessionId && m.cash_session_id !== filters.sessionId) return false;
        if (filters?.from && m.created_at < filters.from) return false;
        if (filters?.to && m.created_at > filters.to) return false;
        return true;
      })
      .sort((a, b) => b.id - a.id);
  }

  async insertCashMovement(input: Omit<CashMovement, 'id' | 'created_at'>): Promise<CashMovement> {
    const cm: CashMovement = {
      id: this.nextIdFn('cash_movements'),
      ...input,
      created_at: new Date().toISOString(),
    };
    this.s.cashMovements.push(cm);
    return { ...cm };
  }

  async listReconciliations(filters?: {
    divisionId?: number;
    from?: string;
    to?: string;
  }): Promise<Reconciliation[]> {
    return this.s.reconciliations
      .filter((r) => {
        if (filters?.divisionId && r.division_id !== filters.divisionId) return false;
        if (filters?.from && r.reconciliation_date < filters.from) return false;
        if (filters?.to && r.reconciliation_date > filters.to) return false;
        return true;
      })
      .map((r) => ({
        ...r,
        division_name: this.s.divisions.find((d) => d.id === r.division_id)?.name,
      }))
      .sort((a, b) => b.id - a.id);
  }

  async insertReconciliation(
    input: Omit<Reconciliation, 'id' | 'created_at' | 'reconciliation_date' | 'division_name'>,
  ): Promise<Reconciliation> {
    const now = new Date().toISOString();
    const rec: Reconciliation = {
      id: this.nextIdFn('reconciliations'),
      ...input,
      reconciliation_date: now,
      created_at: now,
    };
    this.s.reconciliations.push(rec);
    return {
      ...rec,
      division_name: this.s.divisions.find((d) => d.id === rec.division_id)?.name,
    };
  }

  async insertAuditLog(input: Omit<AuditLog, 'id' | 'created_at'>): Promise<AuditLog> {
    const log: AuditLog = {
      id: this.nextIdFn('audit_logs'),
      ...input,
      created_at: new Date().toISOString(),
    };
    this.s.auditLogs.push(log);
    return { ...log };
  }

  async listAuditLogs(filters?: { divisionId?: number; limit?: number }): Promise<AuditLog[]> {
    const limit = Math.min(Math.max(filters?.limit ?? 200, 1), 1000);
    return this.s.auditLogs
      .filter((l) => (filters?.divisionId ? l.division_id === filters.divisionId : true))
      .sort((a, b) => b.id - a.id)
      .slice(0, limit);
  }
}

export class MemoryDataStore implements DataStore {
  private snapshot: StoreSnapshot = createInitialSnapshot();
  private counters: Record<string, number> = { expense_categories: 8, divisions: 2, settings: 1 };
  private lockPromise: Promise<void> = Promise.resolve();

  async init(): Promise<void> {
    // Idempotent initialization: preserve existing data if already initialized
  }

  async healthCheck(): Promise<DbHealthInfo> {
    return {
      engine: 'memory-preview',
      connected: true,
      message: 'Preview mode active (set DATABASE_URL to connect PostgreSQL).',
    };
  }

  async withTransaction<T>(fn: (tx: DbTransaction) => Promise<T>): Promise<T> {
    const prev = this.lockPromise;
    let release!: () => void;
    this.lockPromise = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;

    const backupSnapshot = structuredClone(this.snapshot);
    const backupCounters = { ...this.counters };

    try {
      const nextId = (table: string) => {
        this.counters[table] = (this.counters[table] ?? 0) + 1;
        return this.counters[table];
      };
      const tx = new MemoryTx(this.snapshot, nextId);
      const result = await fn(tx);
      return result;
    } catch (err) {
      // Atomic rollback on error
      this.snapshot = backupSnapshot;
      this.counters = backupCounters;
      throw err;
    } finally {
      release();
    }
  }

  async read<T>(fn: (tx: DbTransaction) => Promise<T>): Promise<T> {
    const tx = new MemoryTx(this.snapshot, () => {
      throw new Error('Write operation attempted inside read-only context.');
    });
    return fn(tx);
  }
}
