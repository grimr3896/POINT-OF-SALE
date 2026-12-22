import { Pool, type PoolClient } from 'pg';
import { POSTGRES_SCHEMA_SQL, seedPostgresDefaults } from './pgSchema.ts';
import {
  computeProductFields,
  type DataStore,
  type DbHealthInfo,
  type DbTransaction,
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

function iso(v: unknown): string {
  if (!v) return '';
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

function isoOpt(v: unknown): string | null {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

function mapProductRow(row: Record<string, unknown>, units?: ProductUnit[]): Product {
  return computeProductFields({
    id: Number(row.id),
    sku: String(row.sku),
    name: String(row.name),
    image_url: row.image_url ? String(row.image_url) : '',
    category_id: row.category_id === null ? null : Number(row.category_id),
    category_name: row.category_name ? String(row.category_name) : undefined,
    supplier_id: row.supplier_id === null ? null : Number(row.supplier_id),
    supplier_name: row.supplier_name ? String(row.supplier_name) : undefined,
    division_id: row.division_id === null ? null : Number(row.division_id),
    division_name: row.division_name ? String(row.division_name) : undefined,
    is_bottle: Boolean(row.is_bottle),
    unit_name: String(row.unit_name),
    bottle_volume_ml: Number(row.bottle_volume_ml),
    shot_volume_ml: Number(row.shot_volume_ml),
    buying_price: Number(row.buying_price),
    selling_price: Number(row.selling_price),
    selling_price_shot: Number(row.selling_price_shot),
    stock_quantity: Number(row.stock_quantity),
    min_stock_level: Number(row.min_stock_level),
    active: Boolean(row.active),
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at),
    units,
  });
}

class PgTx implements DbTransaction {
  private readonly client: PoolClient;

  constructor(client: PoolClient) {
    this.client = client;
  }

  async countAdministrators(): Promise<number> {
    const res = await this.client.query(
      "SELECT COUNT(*)::int AS cnt FROM administrators WHERE role = 'admin'",
    );
    return Number(res.rows[0].cnt);
  }

  async listUsers(): Promise<Administrator[]> {
    const res = await this.client.query('SELECT * FROM administrators ORDER BY id ASC');
    return res.rows.map((r) => ({
      ...r,
      role: (r.role || 'admin') as UserRole,
      created_at: iso(r.created_at),
      last_login_at: isoOpt(r.last_login_at),
    }));
  }

  async getAdministratorByUsername(username: string): Promise<Administrator | null> {
    const res = await this.client.query(
      'SELECT * FROM administrators WHERE LOWER(username) = LOWER($1) OR (email <> \'\' AND LOWER(email) = LOWER($1)) LIMIT 1',
      [username.trim()],
    );
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    return {
      ...r,
      role: (r.role || 'admin') as UserRole,
      created_at: iso(r.created_at),
      last_login_at: isoOpt(r.last_login_at),
    };
  }

  async getAdministratorById(id: number): Promise<Administrator | null> {
    const res = await this.client.query('SELECT * FROM administrators WHERE id = $1', [id]);
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    return {
      ...r,
      role: (r.role || 'admin') as UserRole,
      created_at: iso(r.created_at),
      last_login_at: isoOpt(r.last_login_at),
    };
  }

  async createAdministrator(input: {
    username: string;
    full_name: string;
    email: string;
    role?: UserRole;
    password_hash: string;
  }): Promise<Administrator> {
    const res = await this.client.query(
      `INSERT INTO administrators (username, full_name, email, role, password_hash)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [input.username, input.full_name, input.email, input.role ?? 'admin', input.password_hash],
    );
    const r = res.rows[0];
    return {
      ...r,
      role: (r.role || 'admin') as UserRole,
      created_at: iso(r.created_at),
      last_login_at: isoOpt(r.last_login_at),
    };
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
    const cur = await this.getAdministratorById(id);
    if (!cur) throw new Error('User account not found.');
    const res = await this.client.query(
      `UPDATE administrators SET full_name = $1, email = $2, active = $3, password_hash = $4
       WHERE id = $5 RETURNING *`,
      [
        input.full_name ?? cur.full_name,
        input.email ?? cur.email,
        input.active ?? cur.active,
        input.password_hash ?? cur.password_hash,
        id,
      ],
    );
    const r = res.rows[0];
    return {
      ...r,
      role: (r.role || 'admin') as UserRole,
      created_at: iso(r.created_at),
      last_login_at: isoOpt(r.last_login_at),
    };
  }

  async updateAdministratorLogin(id: number): Promise<void> {
    await this.client.query('UPDATE administrators SET last_login_at = NOW() WHERE id = $1', [id]);
  }

  async updateAdministratorPassword(id: number, password_hash: string): Promise<void> {
    await this.client.query('UPDATE administrators SET password_hash = $1 WHERE id = $2', [
      password_hash,
      id,
    ]);
  }

  async createSession(input: {
    administrator_id: number;
    token_hash: string;
    expires_at: string;
  }): Promise<AdminSession> {
    const res = await this.client.query(
      `INSERT INTO admin_sessions (administrator_id, token_hash, expires_at)
       VALUES ($1, $2, $3) RETURNING *`,
      [input.administrator_id, input.token_hash, input.expires_at],
    );
    const r = res.rows[0];
    return { ...r, expires_at: iso(r.expires_at), created_at: iso(r.created_at) };
  }

  async getSessionByTokenHash(token_hash: string): Promise<AdminSession | null> {
    const res = await this.client.query(
      'SELECT * FROM admin_sessions WHERE token_hash = $1 AND expires_at > NOW() LIMIT 1',
      [token_hash],
    );
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    return { ...r, expires_at: iso(r.expires_at), created_at: iso(r.created_at) };
  }

  async deleteSessionByTokenHash(token_hash: string): Promise<void> {
    await this.client.query('DELETE FROM admin_sessions WHERE token_hash = $1', [token_hash]);
  }

  async deleteSessionsByAdmin(administrator_id: number): Promise<void> {
    await this.client.query('DELETE FROM admin_sessions WHERE administrator_id = $1', [
      administrator_id,
    ]);
  }

  async listDivisions(): Promise<BusinessDivision[]> {
    const res = await this.client.query('SELECT * FROM business_divisions ORDER BY code ASC');
    return res.rows.map((r) => ({ ...r, updated_at: iso(r.updated_at) }));
  }

  async getDivisionById(id: number): Promise<BusinessDivision | null> {
    const res = await this.client.query('SELECT * FROM business_divisions WHERE id = $1', [id]);
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    return { ...r, updated_at: iso(r.updated_at) };
  }

  async getDivisionByCode(code: DivisionCode): Promise<BusinessDivision | null> {
    const res = await this.client.query('SELECT * FROM business_divisions WHERE code = $1', [code]);
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    return { ...r, updated_at: iso(r.updated_at) };
  }

  async updateDivision(
    id: number,
    input: { name: string; description: string },
  ): Promise<BusinessDivision> {
    const res = await this.client.query(
      `UPDATE business_divisions SET name = $1, description = $2, updated_at = NOW()
       WHERE id = $3 RETURNING *`,
      [input.name, input.description, id],
    );
    if (res.rowCount === 0) throw new Error('Division not found.');
    const r = res.rows[0];
    return { ...r, updated_at: iso(r.updated_at) };
  }

  async getSettings(): Promise<SystemSettings> {
    const res = await this.client.query('SELECT * FROM settings ORDER BY id ASC LIMIT 1');
    const r = res.rows[0];
    return {
      ...r,
      default_tax_rate: Number(r.default_tax_rate),
      updated_at: iso(r.updated_at),
    };
  }

  async updateSettings(
    input: Partial<Omit<SystemSettings, 'id' | 'updated_at'>>,
  ): Promise<SystemSettings> {
    const current = await this.getSettings();
    const res = await this.client.query(
      `UPDATE settings SET
         business_name = $1,
         business_address = $2,
         business_phone = $3,
         currency_code = $4,
         currency_symbol = $5,
         tax_enabled = $6,
         default_tax_rate = $7,
         receipt_footer = $8,
         updated_at = NOW()
       WHERE id = $9 RETURNING *`,
      [
        input.business_name ?? current.business_name,
        input.business_address ?? current.business_address,
        input.business_phone ?? current.business_phone,
        input.currency_code ?? current.currency_code,
        input.currency_symbol ?? current.currency_symbol,
        input.tax_enabled ?? current.tax_enabled,
        input.default_tax_rate ?? current.default_tax_rate,
        input.receipt_footer ?? current.receipt_footer,
        current.id,
      ],
    );
    const r = res.rows[0];
    return {
      ...r,
      default_tax_rate: Number(r.default_tax_rate),
      updated_at: iso(r.updated_at),
    };
  }

  async listCategories(): Promise<Category[]> {
    const res = await this.client.query('SELECT * FROM categories ORDER BY name ASC');
    return res.rows.map((r) => ({ ...r, created_at: iso(r.created_at) }));
  }

  async createCategory(input: { name: string; description: string }): Promise<Category> {
    const res = await this.client.query(
      'INSERT INTO categories (name, description) VALUES ($1, $2) RETURNING *',
      [input.name, input.description],
    );
    const r = res.rows[0];
    return { ...r, created_at: iso(r.created_at) };
  }

  async updateCategory(
    id: number,
    input: { name: string; description: string; active: boolean },
  ): Promise<Category> {
    const res = await this.client.query(
      'UPDATE categories SET name = $1, description = $2, active = $3 WHERE id = $4 RETURNING *',
      [input.name, input.description, input.active, id],
    );
    if (res.rowCount === 0) throw new Error('Category not found.');
    const r = res.rows[0];
    return { ...r, created_at: iso(r.created_at) };
  }

  async listSuppliers(): Promise<Supplier[]> {
    const res = await this.client.query('SELECT * FROM suppliers ORDER BY name ASC');
    return res.rows.map((r) => ({ ...r, created_at: iso(r.created_at) }));
  }

  async getSupplierById(id: number): Promise<Supplier | null> {
    const res = await this.client.query('SELECT * FROM suppliers WHERE id = $1', [id]);
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    return { ...r, created_at: iso(r.created_at) };
  }

  async createSupplier(input: Omit<Supplier, 'id' | 'active' | 'created_at'>): Promise<Supplier> {
    const res = await this.client.query(
      `INSERT INTO suppliers (name, contact_person, phone, email, address)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [input.name, input.contact_person, input.phone, input.email, input.address],
    );
    const r = res.rows[0];
    return { ...r, created_at: iso(r.created_at) };
  }

  async updateSupplier(
    id: number,
    input: Partial<Omit<Supplier, 'id' | 'created_at'>>,
  ): Promise<Supplier> {
    const cur = await this.getSupplierById(id);
    if (!cur) throw new Error('Supplier not found.');
    const res = await this.client.query(
      `UPDATE suppliers SET name = $1, contact_person = $2, phone = $3, email = $4, address = $5, active = $6
       WHERE id = $7 RETURNING *`,
      [
        input.name ?? cur.name,
        input.contact_person ?? cur.contact_person,
        input.phone ?? cur.phone,
        input.email ?? cur.email,
        input.address ?? cur.address,
        input.active ?? cur.active,
        id,
      ],
    );
    const r = res.rows[0];
    return { ...r, created_at: iso(r.created_at) };
  }

  async listProducts(includeInactive = true): Promise<Product[]> {
    const whereClause = includeInactive ? '' : 'WHERE p.active = TRUE';
    const res = await this.client.query(
      `SELECT p.*, c.name AS category_name, s.name AS supplier_name, d.name AS division_name
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN suppliers s ON s.id = p.supplier_id
       LEFT JOIN business_divisions d ON d.id = COALESCE(p.division_id, 1)
       ${whereClause}
       ORDER BY p.name ASC`,
    );
    const unitsRes = await this.client.query('SELECT * FROM product_units ORDER BY id ASC');
    const unitsByProduct = new Map<number, ProductUnit[]>();
    for (const u of unitsRes.rows) {
      const pid = Number(u.product_id);
      const list = unitsByProduct.get(pid) ?? [];
      list.push({
        id: Number(u.id),
        product_id: pid,
        unit_type: u.unit_type,
        unit_label: String(u.unit_label),
        base_quantity: Number(u.base_quantity),
        selling_price: Number(u.selling_price),
        active: Boolean(u.active),
      });
      unitsByProduct.set(pid, list);
    }
    return res.rows.map((r) => mapProductRow(r, unitsByProduct.get(Number(r.id)) ?? []));
  }

  async getProductById(id: number, lock = false): Promise<Product | null> {
    const lockSql = lock ? 'FOR UPDATE OF p' : '';
    const res = await this.client.query(
      `SELECT p.*, c.name AS category_name, s.name AS supplier_name, d.name AS division_name
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN suppliers s ON s.id = p.supplier_id
       LEFT JOIN business_divisions d ON d.id = COALESCE(p.division_id, 1)
       WHERE p.id = $1 ${lockSql}`,
      [id],
    );
    if (res.rowCount === 0) return null;
    const unitsRes = await this.client.query(
      'SELECT * FROM product_units WHERE product_id = $1 ORDER BY id ASC',
      [id],
    );
    const units: ProductUnit[] = unitsRes.rows.map((u) => ({
      id: Number(u.id),
      product_id: Number(u.product_id),
      unit_type: u.unit_type,
      unit_label: String(u.unit_label),
      base_quantity: Number(u.base_quantity),
      selling_price: Number(u.selling_price),
      active: Boolean(u.active),
    }));
    return mapProductRow(res.rows[0], units);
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
    const res = await this.client.query(
      `INSERT INTO products (
        sku, name, image_url, category_id, supplier_id, division_id, is_bottle, unit_name,
        bottle_volume_ml, shot_volume_ml, buying_price, selling_price, selling_price_shot,
        stock_quantity, min_stock_level
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
      [
        input.sku,
        input.name,
        input.image_url,
        input.category_id,
        input.supplier_id,
        input.division_id,
        input.is_bottle,
        input.unit_name,
        input.bottle_volume_ml,
        input.shot_volume_ml,
        input.buying_price,
        input.selling_price,
        input.selling_price_shot,
        input.stock_quantity,
        input.min_stock_level,
      ],
    );
    const created = await this.getProductById(Number(res.rows[0].id));
    return created!;
  }

  async updateProduct(
    id: number,
    input: Partial<Omit<Product, 'id' | 'created_at' | 'updated_at'>>,
  ): Promise<Product> {
    const cur = await this.getProductById(id, true);
    if (!cur) throw new Error('Product not found.');
    await this.client.query(
      `UPDATE products SET
        sku = $1, name = $2, image_url = $3, category_id = $4, supplier_id = $5, division_id = $6,
        is_bottle = $7, unit_name = $8, bottle_volume_ml = $9, shot_volume_ml = $10,
        buying_price = $11, selling_price = $12, selling_price_shot = $13,
        min_stock_level = $14, active = $15, updated_at = NOW()
      WHERE id = $16`,
      [
        input.sku ?? cur.sku,
        input.name ?? cur.name,
        input.image_url !== undefined ? input.image_url : cur.image_url,
        input.category_id !== undefined ? input.category_id : cur.category_id,
        input.supplier_id !== undefined ? input.supplier_id : cur.supplier_id,
        input.division_id !== undefined ? input.division_id : cur.division_id,
        input.is_bottle ?? cur.is_bottle,
        input.unit_name ?? cur.unit_name,
        input.bottle_volume_ml ?? cur.bottle_volume_ml,
        input.shot_volume_ml ?? cur.shot_volume_ml,
        input.buying_price ?? cur.buying_price,
        input.selling_price ?? cur.selling_price,
        input.selling_price_shot ?? cur.selling_price_shot,
        input.min_stock_level ?? cur.min_stock_level,
        input.active ?? cur.active,
        id,
      ],
    );
    return (await this.getProductById(id))!;
  }

  async deleteProduct(id: number): Promise<void> {
    const product = await this.getProductById(id, true);
    if (!product) throw new Error('Product not found.');

    const history = await this.client.query(
      `SELECT
        EXISTS (SELECT 1 FROM sale_items WHERE product_id = $1) AS has_sales,
        EXISTS (SELECT 1 FROM purchase_items WHERE product_id = $1) AS has_purchases,
        EXISTS (SELECT 1 FROM refund_items WHERE product_id = $1) AS has_refunds,
        EXISTS (SELECT 1 FROM waiter_order_items WHERE product_id = $1) AS has_waiter_orders,
        EXISTS (SELECT 1 FROM inventory_movements WHERE product_id = $1) AS has_inventory_history`,
      [id],
    );
    const refs = history.rows[0];
    if (Object.values(refs).some(Boolean)) {
      throw new Error(
        'This product has transaction or inventory history and cannot be permanently deleted. Its historical records must be preserved.',
      );
    }

    // product_units are configuration rows and are safely removed by the
    // products.product_units foreign key ON DELETE CASCADE constraint.
    const deleted = await this.client.query('DELETE FROM products WHERE id = $1', [id]);
    if (!deleted.rowCount) throw new Error('Product not found.');
  }

  async updateProductStock(id: number, newStockQuantity: number): Promise<void> {
    if (newStockQuantity < 0) {
      throw new Error('Stock cannot become negative.');
    }
    await this.client.query(
      'UPDATE products SET stock_quantity = $1, updated_at = NOW() WHERE id = $2',
      [newStockQuantity, id],
    );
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
    await this.client.query('DELETE FROM product_units WHERE product_id = $1', [productId]);
    for (const u of units) {
      await this.client.query(
        `INSERT INTO product_units (product_id, unit_type, unit_label, base_quantity, selling_price, active)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [productId, u.unit_type, u.unit_label, u.base_quantity, u.selling_price, u.active],
      );
    }
  }

  async listInventoryMovements(filters?: {
    productId?: number;
    divisionId?: number;
    from?: string;
    to?: string;
  }): Promise<InventoryMovement[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (filters?.productId) {
      params.push(filters.productId);
      conds.push(`im.product_id = $${params.length}`);
    }
    if (filters?.divisionId) {
      params.push(filters.divisionId);
      conds.push(`im.division_id = $${params.length}`);
    }
    if (filters?.from) {
      params.push(filters.from);
      conds.push(`im.created_at >= $${params.length}::timestamptz`);
    }
    if (filters?.to) {
      params.push(filters.to);
      conds.push(`im.created_at <= $${params.length}::timestamptz`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const res = await this.client.query(
      `SELECT im.*, p.name AS product_name
       FROM inventory_movements im
       JOIN products p ON p.id = im.product_id
       ${where}
       ORDER BY im.created_at DESC, im.id DESC
       LIMIT 500`,
      params,
    );
    return res.rows.map((r) => ({
      ...r,
      quantity_delta: Number(r.quantity_delta),
      balance_after: Number(r.balance_after),
      created_at: iso(r.created_at),
    }));
  }

  async insertInventoryMovement(
    input: Omit<InventoryMovement, 'id' | 'created_at' | 'product_name'>,
  ): Promise<InventoryMovement> {
    const res = await this.client.query(
      `INSERT INTO inventory_movements (
        product_id, division_id, movement_type, quantity_delta, balance_after,
        unit_label, reference_type, reference_id, reason, recorded_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [
        input.product_id,
        input.division_id,
        input.movement_type,
        input.quantity_delta,
        input.balance_after,
        input.unit_label,
        input.reference_type,
        input.reference_id,
        input.reason,
        input.recorded_by,
      ],
    );
    const r = res.rows[0];
    return {
      ...r,
      quantity_delta: Number(r.quantity_delta),
      balance_after: Number(r.balance_after),
      created_at: iso(r.created_at),
    };
  }

  async listPurchases(filters?: {
    divisionId?: number;
    from?: string;
    to?: string;
  }): Promise<Purchase[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (filters?.divisionId) {
      params.push(filters.divisionId);
      conds.push(`pu.division_id = $${params.length}`);
    }
    if (filters?.from) {
      params.push(filters.from);
      conds.push(`pu.purchased_at >= $${params.length}::timestamptz`);
    }
    if (filters?.to) {
      params.push(filters.to);
      conds.push(`pu.purchased_at <= $${params.length}::timestamptz`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const res = await this.client.query(
      `SELECT pu.*, d.name AS division_name, s.name AS supplier_name
       FROM purchases pu
       JOIN business_divisions d ON d.id = pu.division_id
       JOIN suppliers s ON s.id = pu.supplier_id
       ${where}
       ORDER BY pu.purchased_at DESC, pu.id DESC`,
      params,
    );
    const ids = res.rows.map((r) => Number(r.id));
    const itemsMap = new Map<number, PurchaseItem[]>();
    if (ids.length > 0) {
      const itemsRes = await this.client.query(
        'SELECT * FROM purchase_items WHERE purchase_id = ANY($1::int[]) ORDER BY id ASC',
        [ids],
      );
      for (const it of itemsRes.rows) {
        const pid = Number(it.purchase_id);
        const list = itemsMap.get(pid) ?? [];
        list.push({
          ...it,
          quantity_units: Number(it.quantity_units),
          base_stock_added: Number(it.base_stock_added),
          unit_cost: Number(it.unit_cost),
          line_total: Number(it.line_total),
        });
        itemsMap.set(pid, list);
      }
    }
    return res.rows.map((r) => ({
      ...r,
      total_amount: Number(r.total_amount),
      amount_paid: Number(r.amount_paid),
      balance_due: Number(r.balance_due),
      purchased_at: iso(r.purchased_at),
      created_at: iso(r.created_at),
      items: itemsMap.get(Number(r.id)) ?? [],
    }));
  }

  async getPurchaseById(id: number, lock = false): Promise<Purchase | null> {
    const lockSql = lock ? 'FOR UPDATE OF pu' : '';
    const res = await this.client.query(
      `SELECT pu.*, d.name AS division_name, s.name AS supplier_name
       FROM purchases pu
       JOIN business_divisions d ON d.id = pu.division_id
       JOIN suppliers s ON s.id = pu.supplier_id
       WHERE pu.id = $1 ${lockSql}`,
      [id],
    );
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    const itemsRes = await this.client.query(
      'SELECT * FROM purchase_items WHERE purchase_id = $1 ORDER BY id ASC',
      [id],
    );
    return {
      ...r,
      total_amount: Number(r.total_amount),
      amount_paid: Number(r.amount_paid),
      balance_due: Number(r.balance_due),
      purchased_at: iso(r.purchased_at),
      created_at: iso(r.created_at),
      items: itemsRes.rows.map((it) => ({
        ...it,
        quantity_units: Number(it.quantity_units),
        base_stock_added: Number(it.base_stock_added),
        unit_cost: Number(it.unit_cost),
        line_total: Number(it.line_total),
      })),
    };
  }

  async insertPurchase(
    input: Omit<Purchase, 'id' | 'created_at' | 'division_name' | 'supplier_name' | 'items'>,
    items: Array<Omit<PurchaseItem, 'id' | 'purchase_id'>>,
  ): Promise<Purchase> {
    const res = await this.client.query(
      `INSERT INTO purchases (
        purchase_number, division_id, supplier_id, invoice_reference,
        total_amount, amount_paid, balance_due, payment_status, payment_method,
        notes, recorded_by, purchased_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [
        input.purchase_number,
        input.division_id,
        input.supplier_id,
        input.invoice_reference,
        input.total_amount,
        input.amount_paid,
        input.balance_due,
        input.payment_status,
        input.payment_method,
        input.notes,
        input.recorded_by,
        input.purchased_at,
      ],
    );
    const purchaseId = Number(res.rows[0].id);
    for (const it of items) {
      await this.client.query(
        `INSERT INTO purchase_items (
          purchase_id, product_id, product_name, quantity_units, base_stock_added, unit_cost, line_total
        ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          purchaseId,
          it.product_id,
          it.product_name,
          it.quantity_units,
          it.base_stock_added,
          it.unit_cost,
          it.line_total,
        ],
      );
    }
    return (await this.getPurchaseById(purchaseId))!;
  }

  async updatePurchasePayment(
    id: number,
    amountPaid: number,
    balanceDue: number,
    paymentStatus: 'paid' | 'partial' | 'unpaid',
  ): Promise<Purchase> {
    await this.client.query(
      `UPDATE purchases SET amount_paid = $1, balance_due = $2, payment_status = $3 WHERE id = $4`,
      [amountPaid, balanceDue, paymentStatus, id],
    );
    return (await this.getPurchaseById(id))!;
  }

  async listSupplierPayments(filters?: { divisionId?: number }): Promise<SupplierPayment[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (filters?.divisionId) {
      params.push(filters.divisionId);
      conds.push(`division_id = $${params.length}`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const res = await this.client.query(
      `SELECT * FROM supplier_payments ${where} ORDER BY paid_at DESC, id DESC`,
      params,
    );
    return res.rows.map((r) => ({ ...r, amount: Number(r.amount), paid_at: iso(r.paid_at) }));
  }

  async insertSupplierPayment(
    input: Omit<SupplierPayment, 'id' | 'paid_at'>,
  ): Promise<SupplierPayment> {
    const res = await this.client.query(
      `INSERT INTO supplier_payments (
        purchase_id, division_id, supplier_id, amount, payment_method, reference_code, notes, recorded_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [
        input.purchase_id,
        input.division_id,
        input.supplier_id,
        input.amount,
        input.payment_method,
        input.reference_code,
        input.notes,
        input.recorded_by,
      ],
    );
    const r = res.rows[0];
    return { ...r, amount: Number(r.amount), paid_at: iso(r.paid_at) };
  }

  async listSales(filters?: {
    divisionId?: number;
    from?: string;
    to?: string;
  }): Promise<Sale[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (filters?.divisionId) {
      params.push(filters.divisionId);
      conds.push(`s.division_id = $${params.length}`);
    }
    if (filters?.from) {
      params.push(filters.from);
      conds.push(`s.created_at >= $${params.length}::timestamptz`);
    }
    if (filters?.to) {
      params.push(filters.to);
      conds.push(`s.created_at <= $${params.length}::timestamptz`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const res = await this.client.query(
      `SELECT s.*, d.code AS division_code, d.name AS division_name, w.name AS waiter_name
       FROM sales s
       JOIN business_divisions d ON d.id = s.division_id
       LEFT JOIN waiters w ON w.id = s.waiter_id
       ${where}
       ORDER BY s.created_at DESC, s.id DESC`,
      params,
    );
    const ids = res.rows.map((r) => Number(r.id));
    const itemsMap = new Map<number, SaleItem[]>();
    const paymentsMap = new Map<number, PaymentRecord[]>();
    if (ids.length > 0) {
      const itemsRes = await this.client.query(
        'SELECT * FROM sale_items WHERE sale_id = ANY($1::int[]) ORDER BY id ASC',
        [ids],
      );
      for (const it of itemsRes.rows) {
        const sid = Number(it.sale_id);
        const list = itemsMap.get(sid) ?? [];
        list.push({
          ...it,
          quantity: Number(it.quantity),
          base_stock_deducted: Number(it.base_stock_deducted),
          unit_price: Number(it.unit_price),
          unit_cost: Number(it.unit_cost),
          line_total: Number(it.line_total),
          refunded_qty: Number(it.refunded_qty),
        });
        itemsMap.set(sid, list);
      }
      const payRes = await this.client.query(
        'SELECT * FROM payments WHERE sale_id = ANY($1::int[]) ORDER BY id ASC',
        [ids],
      );
      for (const p of payRes.rows) {
        const sid = Number(p.sale_id);
        const list = paymentsMap.get(sid) ?? [];
        list.push({ ...p, amount: Number(p.amount), created_at: iso(p.created_at) });
        paymentsMap.set(sid, list);
      }
    }
    return res.rows.map((r) => ({
      ...r,
      subtotal: Number(r.subtotal),
      discount_amount: Number(r.discount_amount),
      tax_rate: Number(r.tax_rate),
      tax_amount: Number(r.tax_amount),
      total_amount: Number(r.total_amount),
      amount_paid: Number(r.amount_paid),
      balance_due: Number(r.balance_due),
      created_at: iso(r.created_at),
      items: itemsMap.get(Number(r.id)) ?? [],
      payments: paymentsMap.get(Number(r.id)) ?? [],
    }));
  }

  async getSaleById(id: number, lock = false): Promise<Sale | null> {
    const lockSql = lock ? 'FOR UPDATE OF s' : '';
    const res = await this.client.query(
      `SELECT s.*, d.code AS division_code, d.name AS division_name, w.name AS waiter_name
       FROM sales s
       JOIN business_divisions d ON d.id = s.division_id
       LEFT JOIN waiters w ON w.id = s.waiter_id
       WHERE s.id = $1 ${lockSql}`,
      [id],
    );
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    const itemsRes = await this.client.query(
      'SELECT * FROM sale_items WHERE sale_id = $1 ORDER BY id ASC',
      [id],
    );
    const payRes = await this.client.query(
      'SELECT * FROM payments WHERE sale_id = $1 ORDER BY id ASC',
      [id],
    );
    const refRes = await this.client.query(
      'SELECT * FROM refunds WHERE sale_id = $1 ORDER BY id ASC',
      [id],
    );
    return {
      ...r,
      subtotal: Number(r.subtotal),
      discount_amount: Number(r.discount_amount),
      tax_rate: Number(r.tax_rate),
      tax_amount: Number(r.tax_amount),
      total_amount: Number(r.total_amount),
      amount_paid: Number(r.amount_paid),
      balance_due: Number(r.balance_due),
      created_at: iso(r.created_at),
      items: itemsRes.rows.map((it) => ({
        ...it,
        quantity: Number(it.quantity),
        base_stock_deducted: Number(it.base_stock_deducted),
        unit_price: Number(it.unit_price),
        unit_cost: Number(it.unit_cost),
        line_total: Number(it.line_total),
        refunded_qty: Number(it.refunded_qty),
      })),
      payments: payRes.rows.map((p) => ({
        ...p,
        amount: Number(p.amount),
        created_at: iso(p.created_at),
      })),
      refunds: refRes.rows.map((rf) => ({
        ...rf,
        total_refund_amount: Number(rf.total_refund_amount),
        created_at: iso(rf.created_at),
      })),
    };
  }

  async getSaleByIdempotencyKey(key: string): Promise<Sale | null> {
    const res = await this.client.query(
      'SELECT id FROM sales WHERE idempotency_key = $1 LIMIT 1',
      [key],
    );
    if (res.rowCount === 0) return null;
    return this.getSaleById(Number(res.rows[0].id));
  }

  async insertSale(
    sale: Omit<
      Sale,
      'id' | 'created_at' | 'division_code' | 'division_name' | 'waiter_name' | 'items' | 'payments' | 'refunds'
    >,
    items: Array<Omit<SaleItem, 'id' | 'sale_id'>>,
    payments: Array<Omit<PaymentRecord, 'id' | 'sale_id' | 'created_at'>>,
  ): Promise<Sale> {
    const res = await this.client.query(
      `INSERT INTO sales (
        receipt_number, idempotency_key, division_id, waiter_id, subtotal,
        discount_amount, tax_rate, tax_amount, total_amount, amount_paid, balance_due,
        payment_status, status, notes, cashier_name, created_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
      [
        sale.receipt_number,
        sale.idempotency_key,
        sale.division_id,
        sale.waiter_id,
        sale.subtotal,
        sale.discount_amount,
        sale.tax_rate,
        sale.tax_amount,
        sale.total_amount,
        sale.amount_paid,
        sale.balance_due,
        sale.payment_status,
        sale.status,
        sale.notes,
        sale.cashier_name,
        sale.created_by,
      ],
    );
    const saleId = Number(res.rows[0].id);
    for (const it of items) {
      await this.client.query(
        `INSERT INTO sale_items (
          sale_id, product_id, product_name, unit_type, unit_label, quantity,
          base_stock_deducted, unit_price, unit_cost, line_total, refunded_qty
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          saleId,
          it.product_id,
          it.product_name,
          it.unit_type,
          it.unit_label,
          it.quantity,
          it.base_stock_deducted,
          it.unit_price,
          it.unit_cost,
          it.line_total,
          it.refunded_qty,
        ],
      );
    }
    for (const pay of payments) {
      await this.client.query(
        `INSERT INTO payments (
          division_id, sale_id, waiter_collection_id, payment_method, amount, reference_code, recorded_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          pay.division_id,
          saleId,
          pay.waiter_collection_id,
          pay.payment_method,
          pay.amount,
          pay.reference_code,
          pay.recorded_by,
        ],
      );
    }
    return (await this.getSaleById(saleId))!;
  }

  async updateSaleAfterRefund(
    saleId: number,
    status: Sale['status'],
    itemUpdates: Array<{ saleItemId: number; refundedQty: number }>,
  ): Promise<void> {
    await this.client.query('UPDATE sales SET status = $1 WHERE id = $2', [status, saleId]);
    for (const upd of itemUpdates) {
      await this.client.query('UPDATE sale_items SET refunded_qty = $1 WHERE id = $2', [
        upd.refundedQty,
        upd.saleItemId,
      ]);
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
    await this.client.query(
      `UPDATE sales SET total_amount = $1, amount_paid = $2, balance_due = $3, payment_status = $4, status = $5
       WHERE id = $6`,
      [newTotalAmount, newAmountPaid, newBalanceDue, paymentStatus, status, saleId],
    );
  }

  async insertPayment(input: Omit<PaymentRecord, 'id' | 'created_at'>): Promise<PaymentRecord> {
    const res = await this.client.query(
      `INSERT INTO payments (
        division_id, sale_id, waiter_collection_id, payment_method, amount, reference_code, recorded_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [
        input.division_id,
        input.sale_id,
        input.waiter_collection_id,
        input.payment_method,
        input.amount,
        input.reference_code,
        input.recorded_by,
      ],
    );
    const r = res.rows[0];
    return { ...r, amount: Number(r.amount), created_at: iso(r.created_at) };
  }

  async listPayments(filters?: {
    divisionId?: number;
    from?: string;
    to?: string;
  }): Promise<PaymentRecord[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (filters?.divisionId) {
      params.push(filters.divisionId);
      conds.push(`division_id = $${params.length}`);
    }
    if (filters?.from) {
      params.push(filters.from);
      conds.push(`created_at >= $${params.length}::timestamptz`);
    }
    if (filters?.to) {
      params.push(filters.to);
      conds.push(`created_at <= $${params.length}::timestamptz`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const res = await this.client.query(
      `SELECT * FROM payments ${where} ORDER BY created_at DESC, id DESC`,
      params,
    );
    return res.rows.map((r) => ({ ...r, amount: Number(r.amount), created_at: iso(r.created_at) }));
  }

  async insertRefund(
    refund: Omit<Refund, 'id' | 'created_at' | 'items'>,
    items: Array<Omit<RefundItem, 'id' | 'refund_id' | 'product_name'>>,
  ): Promise<Refund> {
    const res = await this.client.query(
      `INSERT INTO refunds (
        refund_number, division_id, sale_id, total_refund_amount, refund_method, reason, restock_items, recorded_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [
        refund.refund_number,
        refund.division_id,
        refund.sale_id,
        refund.total_refund_amount,
        refund.refund_method,
        refund.reason,
        refund.restock_items,
        refund.recorded_by,
      ],
    );
    const refundId = Number(res.rows[0].id);
    const insertedItems: RefundItem[] = [];
    for (const it of items) {
      const itRes = await this.client.query(
        `INSERT INTO refund_items (
          refund_id, sale_item_id, product_id, quantity_refunded, base_stock_restored, refund_amount
        ) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [
          refundId,
          it.sale_item_id,
          it.product_id,
          it.quantity_refunded,
          it.base_stock_restored,
          it.refund_amount,
        ],
      );
      const r = itRes.rows[0];
      insertedItems.push({
        ...r,
        quantity_refunded: Number(r.quantity_refunded),
        base_stock_restored: Number(r.base_stock_restored),
        refund_amount: Number(r.refund_amount),
      });
    }
    const rf = res.rows[0];
    return {
      ...rf,
      total_refund_amount: Number(rf.total_refund_amount),
      created_at: iso(rf.created_at),
      items: insertedItems,
    };
  }

  async listRefunds(filters?: {
    divisionId?: number;
    from?: string;
    to?: string;
  }): Promise<Refund[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (filters?.divisionId) {
      params.push(filters.divisionId);
      conds.push(`division_id = $${params.length}`);
    }
    if (filters?.from) {
      params.push(filters.from);
      conds.push(`created_at >= $${params.length}::timestamptz`);
    }
    if (filters?.to) {
      params.push(filters.to);
      conds.push(`created_at <= $${params.length}::timestamptz`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const res = await this.client.query(
      `SELECT * FROM refunds ${where} ORDER BY created_at DESC, id DESC`,
      params,
    );
    const ids = res.rows.map((r) => Number(r.id));
    const itemsMap = new Map<number, RefundItem[]>();
    if (ids.length > 0) {
      const itemsRes = await this.client.query(
        `SELECT ri.*, p.name AS product_name
         FROM refund_items ri
         LEFT JOIN products p ON p.id = ri.product_id
         WHERE ri.refund_id = ANY($1::int[])
         ORDER BY ri.id ASC`,
        [ids],
      );
      for (const it of itemsRes.rows) {
        const rid = Number(it.refund_id);
        const list = itemsMap.get(rid) ?? [];
        list.push({
          id: Number(it.id),
          refund_id: rid,
          sale_item_id: Number(it.sale_item_id),
          product_id: Number(it.product_id),
          product_name: it.product_name ? String(it.product_name) : undefined,
          quantity_refunded: Number(it.quantity_refunded),
          base_stock_restored: Number(it.base_stock_restored),
          refund_amount: Number(it.refund_amount),
        });
        itemsMap.set(rid, list);
      }
    }
    return res.rows.map((r) => ({
      ...r,
      total_refund_amount: Number(r.total_refund_amount),
      created_at: iso(r.created_at),
      items: itemsMap.get(Number(r.id)) ?? [],
    }));
  }

  async insertFinancialAdjustment(
    input: Omit<FinancialAdjustment, 'id' | 'created_at'>,
  ): Promise<FinancialAdjustment> {
    const res = await this.client.query(
      `INSERT INTO financial_adjustments (
        division_id, target_type, target_id, adjustment_amount, reason, recorded_by
      ) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [
        input.division_id,
        input.target_type,
        input.target_id,
        input.adjustment_amount,
        input.reason,
        input.recorded_by,
      ],
    );
    const r = res.rows[0];
    return {
      ...r,
      adjustment_amount: Number(r.adjustment_amount),
      created_at: iso(r.created_at),
    };
  }

  async listStaff(): Promise<StaffMember[]> {
    const res = await this.client.query('SELECT * FROM staff ORDER BY full_name ASC');
    return res.rows.map((r) => ({ ...r, created_at: iso(r.created_at) }));
  }

  async createStaff(input: Omit<StaffMember, 'id' | 'active' | 'created_at'>): Promise<StaffMember> {
    const res = await this.client.query(
      'INSERT INTO staff (full_name, role, phone, email) VALUES ($1,$2,$3,$4) RETURNING *',
      [input.full_name, input.role, input.phone, input.email],
    );
    const r = res.rows[0];
    return { ...r, created_at: iso(r.created_at) };
  }

  async updateStaff(
    id: number,
    input: Partial<Omit<StaffMember, 'id' | 'created_at'>>,
  ): Promise<StaffMember> {
    const curRes = await this.client.query('SELECT * FROM staff WHERE id = $1', [id]);
    if (curRes.rowCount === 0) throw new Error('Staff member not found.');
    const cur = curRes.rows[0];
    const res = await this.client.query(
      'UPDATE staff SET full_name = $1, role = $2, phone = $3, email = $4, active = $5 WHERE id = $6 RETURNING *',
      [
        input.full_name ?? cur.full_name,
        input.role ?? cur.role,
        input.phone ?? cur.phone,
        input.email ?? cur.email,
        input.active ?? cur.active,
        id,
      ],
    );
    const r = res.rows[0];
    return { ...r, created_at: iso(r.created_at) };
  }

  async listWaiters(): Promise<Waiter[]> {
    const res = await this.client.query('SELECT * FROM waiters ORDER BY name ASC');
    return res.rows.map((r) => ({ ...r, created_at: iso(r.created_at) }));
  }

  async getWaiterById(id: number): Promise<Waiter | null> {
    const res = await this.client.query('SELECT * FROM waiters WHERE id = $1', [id]);
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    return { ...r, created_at: iso(r.created_at) };
  }

  async createWaiter(input: Omit<Waiter, 'id' | 'active' | 'created_at'>): Promise<Waiter> {
    const res = await this.client.query(
      'INSERT INTO waiters (name, code, phone) VALUES ($1,$2,$3) RETURNING *',
      [input.name, input.code, input.phone],
    );
    const r = res.rows[0];
    return { ...r, created_at: iso(r.created_at) };
  }

  async updateWaiter(
    id: number,
    input: Partial<Omit<Waiter, 'id' | 'created_at'>>,
  ): Promise<Waiter> {
    const cur = await this.getWaiterById(id);
    if (!cur) throw new Error('Waiter not found.');
    const res = await this.client.query(
      'UPDATE waiters SET name = $1, code = $2, phone = $3, active = $4 WHERE id = $5 RETURNING *',
      [
        input.name ?? cur.name,
        input.code ?? cur.code,
        input.phone ?? cur.phone,
        input.active ?? cur.active,
        id,
      ],
    );
    const r = res.rows[0];
    return { ...r, created_at: iso(r.created_at) };
  }

  async listWaiterOrders(filters?: {
    divisionId?: number;
    waiterId?: number;
    from?: string;
    to?: string;
  }): Promise<WaiterOrder[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (filters?.divisionId) {
      params.push(filters.divisionId);
      conds.push(`wo.division_id = $${params.length}`);
    }
    if (filters?.waiterId) {
      params.push(filters.waiterId);
      conds.push(`wo.waiter_id = $${params.length}`);
    }
    if (filters?.from) {
      params.push(filters.from);
      conds.push(`wo.created_at >= $${params.length}::timestamptz`);
    }
    if (filters?.to) {
      params.push(filters.to);
      conds.push(`wo.created_at <= $${params.length}::timestamptz`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const res = await this.client.query(
      `SELECT wo.*, d.name AS division_name, w.name AS waiter_name
       FROM waiter_orders wo
       JOIN business_divisions d ON d.id = wo.division_id
       JOIN waiters w ON w.id = wo.waiter_id
       ${where}
       ORDER BY wo.created_at DESC, wo.id DESC`,
      params,
    );
    const ids = res.rows.map((r) => Number(r.id));
    const itemsMap = new Map<number, WaiterOrderItem[]>();
    const colMap = new Map<number, WaiterCollection[]>();
    if (ids.length > 0) {
      const itemsRes = await this.client.query(
        'SELECT * FROM waiter_order_items WHERE waiter_order_id = ANY($1::int[]) ORDER BY id ASC',
        [ids],
      );
      for (const it of itemsRes.rows) {
        const oid = Number(it.waiter_order_id);
        const list = itemsMap.get(oid) ?? [];
        list.push({
          ...it,
          qty_issued: Number(it.qty_issued),
          qty_returned: Number(it.qty_returned),
          qty_sold: Number(it.qty_sold),
          qty_paid: Number(it.qty_paid || 0),
          base_stock_per_unit: Number(it.base_stock_per_unit),
          unit_price: Number(it.unit_price),
          unit_cost: Number(it.unit_cost),
          line_total: Number(it.line_total),
        });
        itemsMap.set(oid, list);
      }
      const colRes = await this.client.query(
        'SELECT * FROM waiter_collections WHERE waiter_order_id = ANY($1::int[]) ORDER BY id ASC',
        [ids],
      );
      for (const c of colRes.rows) {
        const oid = Number(c.waiter_order_id);
        const list = colMap.get(oid) ?? [];
        list.push({ ...c, amount: Number(c.amount), collected_at: iso(c.collected_at) });
        colMap.set(oid, list);
      }
    }
    return res.rows.map((r) => ({
      ...r,
      total_amount: Number(r.total_amount),
      amount_collected: Number(r.amount_collected),
      balance_due: Number(r.balance_due),
      created_at: iso(r.created_at),
      items: itemsMap.get(Number(r.id)) ?? [],
      collections: colMap.get(Number(r.id)) ?? [],
    }));
  }

  async getWaiterOrderById(id: number, lock = false): Promise<WaiterOrder | null> {
    const lockSql = lock ? 'FOR UPDATE OF wo' : '';
    const res = await this.client.query(
      `SELECT wo.*, d.name AS division_name, w.name AS waiter_name
       FROM waiter_orders wo
       JOIN business_divisions d ON d.id = wo.division_id
       JOIN waiters w ON w.id = wo.waiter_id
       WHERE wo.id = $1 ${lockSql}`,
      [id],
    );
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    const itemsRes = await this.client.query(
      'SELECT * FROM waiter_order_items WHERE waiter_order_id = $1 ORDER BY id ASC',
      [id],
    );
    const colRes = await this.client.query(
      'SELECT * FROM waiter_collections WHERE waiter_order_id = $1 ORDER BY id ASC',
      [id],
    );
    return {
      ...r,
      total_amount: Number(r.total_amount),
      amount_collected: Number(r.amount_collected),
      balance_due: Number(r.balance_due),
      created_at: iso(r.created_at),
      items: itemsRes.rows.map((it) => ({
        ...it,
        qty_issued: Number(it.qty_issued),
        qty_returned: Number(it.qty_returned),
        qty_sold: Number(it.qty_sold),
        qty_paid: Number(it.qty_paid || 0),
        base_stock_per_unit: Number(it.base_stock_per_unit),
        unit_price: Number(it.unit_price),
        unit_cost: Number(it.unit_cost),
        line_total: Number(it.line_total),
      })),
      collections: colRes.rows.map((c) => ({
        ...c,
        amount: Number(c.amount),
        collected_at: iso(c.collected_at),
      })),
    };
  }

  async insertWaiterOrder(
    order: Omit<WaiterOrder, 'id' | 'created_at' | 'division_name' | 'waiter_name' | 'items' | 'collections'>,
    items: Array<Omit<WaiterOrderItem, 'id' | 'waiter_order_id'>>,
  ): Promise<WaiterOrder> {
    const res = await this.client.query(
      `INSERT INTO waiter_orders (
        order_number, division_id, waiter_id, table_label, total_amount,
        amount_collected, balance_due, status, notes, recorded_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [
        order.order_number,
        order.division_id,
        order.waiter_id,
        order.table_label,
        order.total_amount,
        order.amount_collected,
        order.balance_due,
        order.status,
        order.notes,
        order.recorded_by,
      ],
    );
    const orderId = Number(res.rows[0].id);
    for (const it of items) {
      await this.client.query(
        `INSERT INTO waiter_order_items (
          waiter_order_id, product_id, product_name, unit_type, unit_label,
          qty_issued, qty_returned, qty_sold, qty_paid, base_stock_per_unit, unit_price, unit_cost, line_total
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          orderId,
          it.product_id,
          it.product_name,
          it.unit_type,
          it.unit_label,
          it.qty_issued,
          it.qty_returned,
          it.qty_sold,
          it.qty_paid ?? 0,
          it.base_stock_per_unit,
          it.unit_price,
          it.unit_cost,
          it.line_total,
        ],
      );
    }
    return (await this.getWaiterOrderById(orderId))!;
  }

  async updateWaiterOrderItemReturn(
    itemId: number,
    qtyReturned: number,
    qtySold: number,
    lineTotal: number,
  ): Promise<void> {
    await this.client.query(
      'UPDATE waiter_order_items SET qty_returned = $1, qty_sold = $2, line_total = $3 WHERE id = $4',
      [qtyReturned, qtySold, lineTotal, itemId],
    );
  }

  async updateWaiterOrderItemPaid(itemId: number, qtyPaid: number): Promise<void> {
    await this.client.query('UPDATE waiter_order_items SET qty_paid = $1 WHERE id = $2', [
      qtyPaid,
      itemId,
    ]);
  }

  async updateWaiterOrderTotals(
    orderId: number,
    totalAmount: number,
    amountCollected: number,
    balanceDue: number,
    status: WaiterOrder['status'],
  ): Promise<void> {
    await this.client.query(
      `UPDATE waiter_orders SET total_amount = $1, amount_collected = $2, balance_due = $3, status = $4
       WHERE id = $5`,
      [totalAmount, amountCollected, balanceDue, status, orderId],
    );
  }

  async insertWaiterCollection(
    input: Omit<WaiterCollection, 'id' | 'collected_at'>,
  ): Promise<WaiterCollection> {
    const res = await this.client.query(
      `INSERT INTO waiter_collections (
        division_id, waiter_id, waiter_order_id, amount, payment_method, reference_code, notes, recorded_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [
        input.division_id,
        input.waiter_id,
        input.waiter_order_id,
        input.amount,
        input.payment_method,
        input.reference_code,
        input.notes,
        input.recorded_by,
      ],
    );
    const r = res.rows[0];
    return { ...r, amount: Number(r.amount), collected_at: iso(r.collected_at) };
  }

  async listExpenseCategories(): Promise<ExpenseCategory[]> {
    const res = await this.client.query('SELECT * FROM expense_categories ORDER BY name ASC');
    return res.rows;
  }

  async createExpenseCategory(input: {
    name: string;
    description: string;
  }): Promise<ExpenseCategory> {
    const res = await this.client.query(
      'INSERT INTO expense_categories (name, description) VALUES ($1,$2) RETURNING *',
      [input.name, input.description],
    );
    return res.rows[0];
  }

  async listExpenses(filters?: {
    divisionId?: number;
    from?: string;
    to?: string;
  }): Promise<Expense[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (filters?.divisionId) {
      params.push(filters.divisionId);
      conds.push(`e.division_id = $${params.length}`);
    }
    if (filters?.from) {
      params.push(filters.from.slice(0, 10));
      conds.push(`e.expense_date >= $${params.length}::date`);
    }
    if (filters?.to) {
      params.push(filters.to.slice(0, 10));
      conds.push(`e.expense_date <= $${params.length}::date`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const res = await this.client.query(
      `SELECT e.*, d.name AS division_name
       FROM expenses e
       JOIN business_divisions d ON d.id = e.division_id
       ${where}
       ORDER BY e.expense_date DESC, e.id DESC`,
      params,
    );
    return res.rows.map((r) => ({
      ...r,
      amount: Number(r.amount),
      expense_date:
        r.expense_date instanceof Date
          ? r.expense_date.toISOString().slice(0, 10)
          : String(r.expense_date).slice(0, 10),
      created_at: iso(r.created_at),
    }));
  }

  async getExpenseById(id: number): Promise<Expense | null> {
    const res = await this.client.query(
      `SELECT e.*, d.name AS division_name
       FROM expenses e
       JOIN business_divisions d ON d.id = e.division_id
       WHERE e.id = $1`,
      [id],
    );
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    return {
      ...r,
      amount: Number(r.amount),
      expense_date:
        r.expense_date instanceof Date
          ? r.expense_date.toISOString().slice(0, 10)
          : String(r.expense_date).slice(0, 10),
      created_at: iso(r.created_at),
    };
  }

  async insertExpense(
    input: Omit<Expense, 'id' | 'created_at' | 'division_name'>,
  ): Promise<Expense> {
    const res = await this.client.query(
      `INSERT INTO expenses (
        division_id, category_id, category_name, description, amount, expense_date,
        payment_method, responsible_person, reference_code, is_adjustment, adjustment_of_id, recorded_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [
        input.division_id,
        input.category_id,
        input.category_name,
        input.description,
        input.amount,
        input.expense_date,
        input.payment_method,
        input.responsible_person,
        input.reference_code,
        input.is_adjustment,
        input.adjustment_of_id,
        input.recorded_by,
      ],
    );
    return (await this.getExpenseById(Number(res.rows[0].id)))!;
  }

  async getOpenCashSession(divisionId: number, lock = false): Promise<CashSession | null> {
    const lockSql = lock ? 'FOR UPDATE OF cs' : '';
    const res = await this.client.query(
      `SELECT cs.*, d.name AS division_name
       FROM cash_sessions cs
       JOIN business_divisions d ON d.id = cs.division_id
       WHERE cs.division_id = $1 AND cs.status = 'open'
       ORDER BY cs.opened_at DESC LIMIT 1 ${lockSql}`,
      [divisionId],
    );
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    return {
      ...r,
      opening_balance: Number(r.opening_balance),
      expected_closing: r.expected_closing === null ? null : Number(r.expected_closing),
      actual_closing: r.actual_closing === null ? null : Number(r.actual_closing),
      variance: r.variance === null ? null : Number(r.variance),
      opened_at: iso(r.opened_at),
      closed_at: isoOpt(r.closed_at),
    };
  }

  async listCashSessions(divisionId?: number): Promise<CashSession[]> {
    const cond = divisionId ? 'WHERE cs.division_id = $1' : '';
    const params = divisionId ? [divisionId] : [];
    const res = await this.client.query(
      `SELECT cs.*, d.name AS division_name
       FROM cash_sessions cs
       JOIN business_divisions d ON d.id = cs.division_id
       ${cond}
       ORDER BY cs.opened_at DESC, cs.id DESC`,
      params,
    );
    return res.rows.map((r) => ({
      ...r,
      opening_balance: Number(r.opening_balance),
      expected_closing: r.expected_closing === null ? null : Number(r.expected_closing),
      actual_closing: r.actual_closing === null ? null : Number(r.actual_closing),
      variance: r.variance === null ? null : Number(r.variance),
      opened_at: iso(r.opened_at),
      closed_at: isoOpt(r.closed_at),
    }));
  }

  async getCashSessionById(id: number): Promise<CashSession | null> {
    const res = await this.client.query(
      `SELECT cs.*, d.name AS division_name
       FROM cash_sessions cs
       JOIN business_divisions d ON d.id = cs.division_id
       WHERE cs.id = $1`,
      [id],
    );
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    return {
      ...r,
      opening_balance: Number(r.opening_balance),
      expected_closing: r.expected_closing === null ? null : Number(r.expected_closing),
      actual_closing: r.actual_closing === null ? null : Number(r.actual_closing),
      variance: r.variance === null ? null : Number(r.variance),
      opened_at: iso(r.opened_at),
      closed_at: isoOpt(r.closed_at),
    };
  }

  async insertCashSession(
    input: Omit<CashSession, 'id' | 'opened_at' | 'division_name'>,
  ): Promise<CashSession> {
    const res = await this.client.query(
      `INSERT INTO cash_sessions (
        division_id, opening_balance, expected_closing, actual_closing, variance, status, notes, opened_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [
        input.division_id,
        input.opening_balance,
        input.expected_closing,
        input.actual_closing,
        input.variance,
        input.status,
        input.notes,
        input.opened_by,
      ],
    );
    return (await this.getCashSessionById(Number(res.rows[0].id)))!;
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
    await this.client.query(
      `UPDATE cash_sessions SET
         expected_closing = $1, actual_closing = $2, variance = $3,
         status = 'closed', closed_by = $4, notes = $5, closed_at = NOW()
       WHERE id = $6`,
      [
        input.expected_closing,
        input.actual_closing,
        input.variance,
        input.closed_by,
        input.notes,
        sessionId,
      ],
    );
    return (await this.getCashSessionById(sessionId))!;
  }

  async listCashMovements(filters?: {
    divisionId?: number;
    sessionId?: number;
    from?: string;
    to?: string;
  }): Promise<CashMovement[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (filters?.divisionId) {
      params.push(filters.divisionId);
      conds.push(`division_id = $${params.length}`);
    }
    if (filters?.sessionId) {
      params.push(filters.sessionId);
      conds.push(`cash_session_id = $${params.length}`);
    }
    if (filters?.from) {
      params.push(filters.from);
      conds.push(`created_at >= $${params.length}::timestamptz`);
    }
    if (filters?.to) {
      params.push(filters.to);
      conds.push(`created_at <= $${params.length}::timestamptz`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const res = await this.client.query(
      `SELECT * FROM cash_movements ${where} ORDER BY created_at DESC, id DESC`,
      params,
    );
    return res.rows.map((r) => ({ ...r, amount: Number(r.amount), created_at: iso(r.created_at) }));
  }

  async insertCashMovement(input: Omit<CashMovement, 'id' | 'created_at'>): Promise<CashMovement> {
    const res = await this.client.query(
      `INSERT INTO cash_movements (
        division_id, cash_session_id, movement_type, amount, description, reference_type, reference_id, recorded_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [
        input.division_id,
        input.cash_session_id,
        input.movement_type,
        input.amount,
        input.description,
        input.reference_type,
        input.reference_id,
        input.recorded_by,
      ],
    );
    const r = res.rows[0];
    return { ...r, amount: Number(r.amount), created_at: iso(r.created_at) };
  }

  async listReconciliations(filters?: {
    divisionId?: number;
    from?: string;
    to?: string;
  }): Promise<Reconciliation[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (filters?.divisionId) {
      params.push(filters.divisionId);
      conds.push(`rc.division_id = $${params.length}`);
    }
    if (filters?.from) {
      params.push(filters.from);
      conds.push(`rc.reconciliation_date >= $${params.length}::timestamptz`);
    }
    if (filters?.to) {
      params.push(filters.to);
      conds.push(`rc.reconciliation_date <= $${params.length}::timestamptz`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const res = await this.client.query(
      `SELECT rc.*, d.name AS division_name
       FROM reconciliations rc
       JOIN business_divisions d ON d.id = rc.division_id
       ${where}
       ORDER BY rc.reconciliation_date DESC, rc.id DESC`,
      params,
    );
    return res.rows.map((r) => ({
      ...r,
      opening_cash: Number(r.opening_cash),
      cash_sales: Number(r.cash_sales),
      cash_expenses: Number(r.cash_expenses),
      cash_withdrawals: Number(r.cash_withdrawals),
      cash_deposits: Number(r.cash_deposits),
      cash_refunds: Number(r.cash_refunds),
      expected_cash: Number(r.expected_cash),
      actual_cash: Number(r.actual_cash),
      difference: Number(r.difference),
      reconciliation_date: iso(r.reconciliation_date),
      created_at: iso(r.created_at),
    }));
  }

  async insertReconciliation(
    input: Omit<Reconciliation, 'id' | 'created_at' | 'reconciliation_date' | 'division_name'>,
  ): Promise<Reconciliation> {
    const res = await this.client.query(
      `INSERT INTO reconciliations (
        division_id, cash_session_id, opening_cash, cash_sales, cash_expenses,
        cash_withdrawals, cash_deposits, cash_refunds, expected_cash, actual_cash,
        difference, notes, reconciled_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [
        input.division_id,
        input.cash_session_id,
        input.opening_cash,
        input.cash_sales,
        input.cash_expenses,
        input.cash_withdrawals,
        input.cash_deposits,
        input.cash_refunds,
        input.expected_cash,
        input.actual_cash,
        input.difference,
        input.notes,
        input.reconciled_by,
      ],
    );
    const r = res.rows[0];
    return {
      ...r,
      opening_cash: Number(r.opening_cash),
      cash_sales: Number(r.cash_sales),
      cash_expenses: Number(r.cash_expenses),
      cash_withdrawals: Number(r.cash_withdrawals),
      cash_deposits: Number(r.cash_deposits),
      cash_refunds: Number(r.cash_refunds),
      expected_cash: Number(r.expected_cash),
      actual_cash: Number(r.actual_cash),
      difference: Number(r.difference),
      reconciliation_date: iso(r.reconciliation_date),
      created_at: iso(r.created_at),
    };
  }

  async insertAuditLog(input: Omit<AuditLog, 'id' | 'created_at'>): Promise<AuditLog> {
    const res = await this.client.query(
      `INSERT INTO audit_logs (
        administrator_id, actor_name, division_id, action, entity_type, entity_id, details, ip_address
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [
        input.administrator_id,
        input.actor_name,
        input.division_id,
        input.action,
        input.entity_type,
        input.entity_id,
        JSON.stringify(input.details ?? {}),
        input.ip_address,
      ],
    );
    const r = res.rows[0];
    return { ...r, created_at: iso(r.created_at) };
  }

  async listAuditLogs(filters?: { divisionId?: number; limit?: number }): Promise<AuditLog[]> {
    const cond = filters?.divisionId ? 'WHERE division_id = $1' : '';
    const params: unknown[] = filters?.divisionId ? [filters.divisionId] : [];
    const limit = Math.min(Math.max(filters?.limit ?? 200, 1), 1000);
    params.push(limit);
    const res = await this.client.query(
      `SELECT * FROM audit_logs ${cond} ORDER BY created_at DESC, id DESC LIMIT $${params.length}`,
      params,
    );
    return res.rows.map((r) => ({ ...r, created_at: iso(r.created_at) }));
  }
}

export class PostgresDataStore implements DataStore {
  private readonly pool: Pool;

  constructor(databaseUrl: string) {
    const sslMode = (process.env.DATABASE_SSL || '').toLowerCase();
    // Supabase PostgreSQL endpoints require TLS. Keep DATABASE_SSL as an
    // explicit override for other PostgreSQL providers as well.
    const isSupabase = /supabase\.(co|com)(?:[:/?]|$)/i.test(databaseUrl);
    const needsSsl =
      isSupabase ||
      sslMode === 'require' ||
      sslMode === 'true' ||
      databaseUrl.includes('sslmode=require') ||
      databaseUrl.includes('ssl=true');

    this.pool = new Pool({
      connectionString: databaseUrl,
      max: 15,
      connectionTimeoutMillis: 15000,
      ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    });

    this.pool.on('error', (err) => {
      console.error('PostgreSQL pool idle client error:', err);
    });
  }

  async init(): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(POSTGRES_SCHEMA_SQL);
      await seedPostgresDefaults(client);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async healthCheck(): Promise<DbHealthInfo> {
    try {
      await this.pool.query('SELECT 1');
      return {
        engine: 'postgresql',
        connected: true,
        message: 'PostgreSQL connected and operational.',
      };
    } catch (error) {
      return {
        engine: 'postgresql',
        connected: false,
        message: error instanceof Error ? error.message : 'PostgreSQL health check failed.',
      };
    }
  }

  async withTransaction<T>(fn: (tx: DbTransaction) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const tx = new PgTx(client);
      const result = await fn(tx);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackErr) {
        console.error('PostgreSQL rollback error:', rollbackErr);
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async read<T>(fn: (tx: DbTransaction) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      const tx = new PgTx(client);
      return await fn(tx);
    } finally {
      client.release();
    }
  }
}
