import type { PoolClient } from 'pg';

export const POSTGRES_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS administrators (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'cashier')),
  password_hash TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_login_at TIMESTAMPTZ,
  auth_user_id UUID
);
ALTER TABLE administrators ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'admin';
ALTER TABLE administrators ADD COLUMN IF NOT EXISTS auth_user_id UUID;
CREATE UNIQUE INDEX IF NOT EXISTS administrators_auth_user_id_uidx ON administrators(auth_user_id) WHERE auth_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS admin_sessions (
  id SERIAL PRIMARY KEY,
  administrator_id INTEGER NOT NULL REFERENCES administrators(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_token_hash ON admin_sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires_at ON admin_sessions(expires_at);

CREATE TABLE IF NOT EXISTS business_divisions (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE CHECK (code IN ('A', 'B')),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS settings (
  id SERIAL PRIMARY KEY,
  business_name TEXT NOT NULL DEFAULT 'GALAXY INN',
  business_address TEXT NOT NULL DEFAULT '',
  business_phone TEXT NOT NULL DEFAULT '',
  currency_code TEXT NOT NULL DEFAULT 'KES',
  currency_symbol TEXT NOT NULL DEFAULT 'KES',
  tax_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  default_tax_rate NUMERIC(6,2) NOT NULL DEFAULT 0.00 CHECK (default_tax_rate >= 0 AND default_tax_rate <= 100),
  receipt_footer TEXT NOT NULL DEFAULT 'Thank you for visiting Galaxy Inn.',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS categories (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS suppliers (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  contact_person TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  image_url TEXT NOT NULL DEFAULT '',
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  supplier_id INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
  division_id INTEGER REFERENCES business_divisions(id) ON DELETE SET NULL,
  is_bottle BOOLEAN NOT NULL DEFAULT FALSE,
  unit_name TEXT NOT NULL DEFAULT 'unit',
  bottle_volume_ml NUMERIC(12,4) NOT NULL DEFAULT 0 CHECK (bottle_volume_ml >= 0),
  shot_volume_ml NUMERIC(12,4) NOT NULL DEFAULT 0 CHECK (shot_volume_ml >= 0),
  buying_price NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (buying_price >= 0),
  selling_price NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (selling_price >= 0),
  selling_price_shot NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (selling_price_shot >= 0),
  stock_quantity NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  min_stock_level NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (min_stock_level >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE products ADD COLUMN IF NOT EXISTS image_url TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);

CREATE TABLE IF NOT EXISTS product_units (
  id SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  unit_type TEXT NOT NULL CHECK (unit_type IN ('unit', 'bottle', 'shot')),
  unit_label TEXT NOT NULL,
  base_quantity NUMERIC(12,4) NOT NULL CHECK (base_quantity > 0),
  selling_price NUMERIC(14,2) NOT NULL CHECK (selling_price >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (product_id, unit_type)
);

CREATE TABLE IF NOT EXISTS purchases (
  id SERIAL PRIMARY KEY,
  purchase_number TEXT NOT NULL UNIQUE,
  division_id INTEGER NOT NULL REFERENCES business_divisions(id) ON DELETE RESTRICT,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  invoice_reference TEXT NOT NULL DEFAULT '',
  total_amount NUMERIC(14,2) NOT NULL CHECK (total_amount >= 0),
  amount_paid NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (amount_paid >= 0),
  balance_due NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (balance_due >= 0),
  payment_status TEXT NOT NULL CHECK (payment_status IN ('paid', 'partial', 'unpaid')),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'mpesa', 'card', 'bank_transfer')),
  notes TEXT NOT NULL DEFAULT '',
  recorded_by TEXT NOT NULL,
  purchased_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_purchases_division ON purchases(division_id, purchased_at);

CREATE TABLE IF NOT EXISTS purchase_items (
  id SERIAL PRIMARY KEY,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE RESTRICT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  product_name TEXT NOT NULL,
  quantity_units NUMERIC(14,4) NOT NULL CHECK (quantity_units > 0),
  base_stock_added NUMERIC(14,4) NOT NULL CHECK (base_stock_added > 0),
  unit_cost NUMERIC(14,2) NOT NULL CHECK (unit_cost >= 0),
  line_total NUMERIC(14,2) NOT NULL CHECK (line_total >= 0)
);

CREATE TABLE IF NOT EXISTS supplier_payments (
  id SERIAL PRIMARY KEY,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE RESTRICT,
  division_id INTEGER NOT NULL REFERENCES business_divisions(id) ON DELETE RESTRICT,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'mpesa', 'card', 'bank_transfer')),
  reference_code TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  recorded_by TEXT NOT NULL,
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_supplier_payments_division ON supplier_payments(division_id, paid_at);

CREATE TABLE IF NOT EXISTS inventory_movements (
  id SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  division_id INTEGER REFERENCES business_divisions(id) ON DELETE RESTRICT,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('purchase', 'sale', 'refund', 'adjustment', 'waiter_issue', 'waiter_return')),
  quantity_delta NUMERIC(14,4) NOT NULL,
  balance_after NUMERIC(14,4) NOT NULL CHECK (balance_after >= 0),
  unit_label TEXT NOT NULL DEFAULT 'unit',
  reference_type TEXT NOT NULL DEFAULT '',
  reference_id INTEGER,
  reason TEXT NOT NULL DEFAULT '',
  recorded_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_product ON inventory_movements(product_id, created_at);

CREATE TABLE IF NOT EXISTS staff (
  id SERIAL PRIMARY KEY,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'Staff',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS waiters (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sales (
  id SERIAL PRIMARY KEY,
  receipt_number TEXT NOT NULL UNIQUE,
  idempotency_key TEXT UNIQUE,
  division_id INTEGER NOT NULL REFERENCES business_divisions(id) ON DELETE RESTRICT,
  waiter_id INTEGER REFERENCES waiters(id) ON DELETE RESTRICT,
  subtotal NUMERIC(14,2) NOT NULL CHECK (subtotal >= 0),
  discount_amount NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (discount_amount >= 0),
  tax_rate NUMERIC(6,2) NOT NULL DEFAULT 0.00 CHECK (tax_rate >= 0),
  tax_amount NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (tax_amount >= 0),
  total_amount NUMERIC(14,2) NOT NULL CHECK (total_amount >= 0),
  amount_paid NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (amount_paid >= 0),
  balance_due NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (balance_due >= 0),
  payment_status TEXT NOT NULL CHECK (payment_status IN ('paid', 'partial', 'credit')),
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'partially_refunded', 'refunded', 'adjusted')),
  notes TEXT NOT NULL DEFAULT '',
  cashier_name TEXT NOT NULL,
  created_by INTEGER REFERENCES administrators(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sales_division_created ON sales(division_id, created_at);
CREATE INDEX IF NOT EXISTS idx_sales_receipt ON sales(receipt_number);

CREATE TABLE IF NOT EXISTS sale_items (
  id SERIAL PRIMARY KEY,
  sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE RESTRICT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  product_name TEXT NOT NULL,
  unit_type TEXT NOT NULL CHECK (unit_type IN ('unit', 'bottle', 'shot')),
  unit_label TEXT NOT NULL,
  quantity NUMERIC(14,4) NOT NULL CHECK (quantity > 0),
  base_stock_deducted NUMERIC(14,4) NOT NULL CHECK (base_stock_deducted > 0),
  unit_price NUMERIC(14,2) NOT NULL CHECK (unit_price >= 0),
  unit_cost NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (unit_cost >= 0),
  line_total NUMERIC(14,2) NOT NULL CHECK (line_total >= 0),
  refunded_qty NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (refunded_qty >= 0)
);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);

CREATE TABLE IF NOT EXISTS waiter_orders (
  id SERIAL PRIMARY KEY,
  order_number TEXT NOT NULL UNIQUE,
  division_id INTEGER NOT NULL REFERENCES business_divisions(id) ON DELETE RESTRICT,
  waiter_id INTEGER NOT NULL REFERENCES waiters(id) ON DELETE RESTRICT,
  table_label TEXT NOT NULL DEFAULT '',
  total_amount NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (total_amount >= 0),
  amount_collected NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (amount_collected >= 0),
  balance_due NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (balance_due >= 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'partial', 'settled', 'returned')),
  notes TEXT NOT NULL DEFAULT '',
  recorded_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_waiter_orders_division ON waiter_orders(division_id, created_at);

CREATE TABLE IF NOT EXISTS waiter_order_items (
  id SERIAL PRIMARY KEY,
  waiter_order_id INTEGER NOT NULL REFERENCES waiter_orders(id) ON DELETE RESTRICT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  product_name TEXT NOT NULL,
  unit_type TEXT NOT NULL CHECK (unit_type IN ('unit', 'bottle', 'shot')),
  unit_label TEXT NOT NULL,
  qty_issued NUMERIC(14,4) NOT NULL CHECK (qty_issued > 0),
  qty_returned NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (qty_returned >= 0),
  qty_sold NUMERIC(14,4) NOT NULL CHECK (qty_sold >= 0),
  qty_paid NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (qty_paid >= 0),
  base_stock_per_unit NUMERIC(14,4) NOT NULL CHECK (base_stock_per_unit > 0),
  unit_price NUMERIC(14,2) NOT NULL CHECK (unit_price >= 0),
  unit_cost NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (unit_cost >= 0),
  line_total NUMERIC(14,2) NOT NULL CHECK (line_total >= 0)
);
ALTER TABLE waiter_order_items ADD COLUMN IF NOT EXISTS qty_paid NUMERIC(14,4) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS waiter_collections (
  id SERIAL PRIMARY KEY,
  division_id INTEGER NOT NULL REFERENCES business_divisions(id) ON DELETE RESTRICT,
  waiter_id INTEGER NOT NULL REFERENCES waiters(id) ON DELETE RESTRICT,
  waiter_order_id INTEGER NOT NULL REFERENCES waiter_orders(id) ON DELETE RESTRICT,
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'mpesa', 'card', 'bank_transfer')),
  reference_code TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  recorded_by TEXT NOT NULL,
  collected_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_waiter_collections_division ON waiter_collections(division_id, collected_at);

CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY,
  division_id INTEGER NOT NULL REFERENCES business_divisions(id) ON DELETE RESTRICT,
  sale_id INTEGER REFERENCES sales(id) ON DELETE RESTRICT,
  waiter_collection_id INTEGER REFERENCES waiter_collections(id) ON DELETE RESTRICT,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'mpesa', 'card', 'bank_transfer')),
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  reference_code TEXT NOT NULL DEFAULT '',
  recorded_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payments_division ON payments(division_id, created_at);

CREATE TABLE IF NOT EXISTS refunds (
  id SERIAL PRIMARY KEY,
  refund_number TEXT NOT NULL UNIQUE,
  division_id INTEGER NOT NULL REFERENCES business_divisions(id) ON DELETE RESTRICT,
  sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE RESTRICT,
  total_refund_amount NUMERIC(14,2) NOT NULL CHECK (total_refund_amount > 0),
  refund_method TEXT NOT NULL CHECK (refund_method IN ('cash', 'mpesa', 'card', 'bank_transfer')),
  reason TEXT NOT NULL,
  restock_items BOOLEAN NOT NULL DEFAULT TRUE,
  recorded_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_refunds_division ON refunds(division_id, created_at);

CREATE TABLE IF NOT EXISTS refund_items (
  id SERIAL PRIMARY KEY,
  refund_id INTEGER NOT NULL REFERENCES refunds(id) ON DELETE RESTRICT,
  sale_item_id INTEGER NOT NULL REFERENCES sale_items(id) ON DELETE RESTRICT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  quantity_refunded NUMERIC(14,4) NOT NULL CHECK (quantity_refunded > 0),
  base_stock_restored NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (base_stock_restored >= 0),
  refund_amount NUMERIC(14,2) NOT NULL CHECK (refund_amount >= 0)
);

CREATE TABLE IF NOT EXISTS expense_categories (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS expenses (
  id SERIAL PRIMARY KEY,
  division_id INTEGER NOT NULL REFERENCES business_divisions(id) ON DELETE RESTRICT,
  category_id INTEGER REFERENCES expense_categories(id) ON DELETE RESTRICT,
  category_name TEXT NOT NULL,
  description TEXT NOT NULL,
  amount NUMERIC(14,2) NOT NULL,
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'mpesa', 'card', 'bank_transfer')),
  responsible_person TEXT NOT NULL,
  reference_code TEXT NOT NULL DEFAULT '',
  is_adjustment BOOLEAN NOT NULL DEFAULT FALSE,
  adjustment_of_id INTEGER REFERENCES expenses(id) ON DELETE RESTRICT,
  recorded_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_expenses_division_date ON expenses(division_id, expense_date);

CREATE TABLE IF NOT EXISTS cash_sessions (
  id SERIAL PRIMARY KEY,
  division_id INTEGER NOT NULL REFERENCES business_divisions(id) ON DELETE RESTRICT,
  opening_balance NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (opening_balance >= 0),
  expected_closing NUMERIC(14,2),
  actual_closing NUMERIC(14,2),
  variance NUMERIC(14,2),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  notes TEXT NOT NULL DEFAULT '',
  opened_by TEXT NOT NULL,
  closed_by TEXT,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_cash_sessions_division ON cash_sessions(division_id, status);

CREATE TABLE IF NOT EXISTS cash_movements (
  id SERIAL PRIMARY KEY,
  division_id INTEGER NOT NULL REFERENCES business_divisions(id) ON DELETE RESTRICT,
  cash_session_id INTEGER NOT NULL REFERENCES cash_sessions(id) ON DELETE RESTRICT,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('opening', 'cash_sale', 'cash_expense', 'withdrawal', 'deposit', 'refund', 'waiter_cash')),
  amount NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  description TEXT NOT NULL,
  reference_type TEXT NOT NULL DEFAULT '',
  reference_id INTEGER,
  recorded_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cash_movements_session ON cash_movements(cash_session_id, created_at);

CREATE TABLE IF NOT EXISTS reconciliations (
  id SERIAL PRIMARY KEY,
  division_id INTEGER NOT NULL REFERENCES business_divisions(id) ON DELETE RESTRICT,
  cash_session_id INTEGER NOT NULL UNIQUE REFERENCES cash_sessions(id) ON DELETE RESTRICT,
  reconciliation_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  opening_cash NUMERIC(14,2) NOT NULL,
  cash_sales NUMERIC(14,2) NOT NULL,
  cash_expenses NUMERIC(14,2) NOT NULL,
  cash_withdrawals NUMERIC(14,2) NOT NULL,
  cash_deposits NUMERIC(14,2) NOT NULL,
  cash_refunds NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  expected_cash NUMERIC(14,2) NOT NULL,
  actual_cash NUMERIC(14,2) NOT NULL,
  difference NUMERIC(14,2) NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  reconciled_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_reconciliations_division ON reconciliations(division_id, reconciliation_date);

CREATE TABLE IF NOT EXISTS financial_adjustments (
  id SERIAL PRIMARY KEY,
  division_id INTEGER NOT NULL REFERENCES business_divisions(id) ON DELETE RESTRICT,
  target_type TEXT NOT NULL CHECK (target_type IN ('sale', 'expense', 'purchase')),
  target_id INTEGER NOT NULL,
  adjustment_amount NUMERIC(14,2) NOT NULL,
  reason TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS authorized_devices (
  id BIGSERIAL PRIMARY KEY,
  administrator_id INTEGER NOT NULL REFERENCES administrators(id) ON DELETE CASCADE,
  device_token_hash TEXT NOT NULL UNIQUE,
  device_name TEXT NOT NULL DEFAULT 'Unknown device',
  user_agent TEXT NOT NULL DEFAULT '',
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_ip INET,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','revoked')),
  approved_at TIMESTAMPTZ,
  approved_by INTEGER REFERENCES administrators(id) ON DELETE SET NULL,
  revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_authorized_devices_admin_status ON authorized_devices(administrator_id, status);
ALTER TABLE authorized_devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE authorized_devices FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS audit_logs (
  id SERIAL PRIMARY KEY,
  administrator_id INTEGER REFERENCES administrators(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  division_id INTEGER REFERENCES business_divisions(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id INTEGER,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
`;

export async function seedPostgresDefaults(client: PoolClient): Promise<void> {
  await client.query(`
    INSERT INTO business_divisions (code, name, description)
    VALUES
      ('A', 'Admin 1', 'Business 1 Products & Profit Book'),
      ('B', 'Admin 2', 'Business 2 Products & Profit Book')
    ON CONFLICT (code) DO NOTHING;
  `);

  const settingsRes = await client.query('SELECT id FROM settings LIMIT 1');
  if (settingsRes.rowCount === 0) {
    await client.query(`
      INSERT INTO settings (business_name, business_address, business_phone, currency_code, currency_symbol, tax_enabled, default_tax_rate, receipt_footer)
      VALUES ('GALAXY INN', '', '', 'KES', 'KES', FALSE, 16.00, 'Thank you for visiting Galaxy Inn. Goods once sold are subject to management refund policy.');
    `);
  }

  const defaultExpenseCategories = [
    ['Electricity', 'Power & utility bills'],
    ['Rent', 'Premises lease and rent'],
    ['Transport', 'Delivery, fuel, and logistics'],
    ['Salaries', 'Staff wages and allowances'],
    ['Repairs', 'Equipment and building maintenance'],
    ['Cleaning', 'Sanitation and cleaning supplies'],
    ['Supplies', 'Operational consumables'],
    ['Miscellaneous', 'Other operational expenses'],
  ];

  for (const [name, description] of defaultExpenseCategories) {
    await client.query(
      `INSERT INTO expense_categories (name, description) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING`,
      [name, description],
    );
  }
}
