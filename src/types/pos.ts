export type DivisionCode = 'A' | 'B';
export type DivisionScope = 'A' | 'B' | 'CONSOLIDATED';
export type UserRole = 'admin' | 'cashier';

export type PaymentMethod = 'cash' | 'mpesa' | 'card' | 'bank_transfer';

export interface BusinessDivision {
  id: number;
  code: DivisionCode;
  name: string;
  description: string;
  active: boolean;
  updated_at: string;
}

export interface SystemSettings {
  id: number;
  business_name: string;
  business_address: string;
  business_phone: string;
  currency_code: string;
  currency_symbol: string;
  tax_enabled: boolean;
  default_tax_rate: number;
  receipt_footer: string;
  updated_at: string;
}

export interface Administrator {
  id: number;
  username: string;
  full_name: string;
  email: string;
  role: UserRole;
  password_hash: string;
  active: boolean;
  created_at: string;
  last_login_at: string | null;
}

export interface AdminSession {
  id: number;
  administrator_id: number;
  token_hash: string;
  expires_at: string;
  created_at: string;
}

export interface Category {
  id: number;
  name: string;
  description: string;
  active: boolean;
  created_at: string;
}

export interface ProductUnit {
  id: number;
  product_id: number;
  unit_type: 'unit' | 'bottle' | 'shot';
  unit_label: string;
  base_quantity: number;
  selling_price: number;
  active: boolean;
}

export interface Product {
  id: number;
  sku: string;
  name: string;
  image_url: string;
  category_id: number | null;
  category_name?: string;
  supplier_id: number | null;
  supplier_name?: string;
  division_id: number | null;
  division_name?: string;
  is_bottle: boolean;
  unit_name: string;
  bottle_volume_ml: number;
  shot_volume_ml: number;
  buying_price: number;
  selling_price: number;
  selling_price_shot: number;
  stock_quantity: number; // Base units: count if !is_bottle, total ml if is_bottle
  min_stock_level: number; // Base units: count if !is_bottle, ml if is_bottle
  active: boolean;
  created_at: string;
  updated_at: string;
  // Computed fields returned to UI
  available_bottles?: number;
  available_full_bottles?: number;
  remaining_open_bottle_ml?: number;
  available_shots?: number;
  cost_per_base_unit?: number;
  units?: ProductUnit[];
}

export interface Supplier {
  id: number;
  name: string;
  contact_person: string;
  phone: string;
  email: string;
  address: string;
  active: boolean;
  created_at: string;
}

export interface PurchaseItem {
  id: number;
  purchase_id: number;
  product_id: number;
  product_name: string;
  quantity_units: number;
  base_stock_added: number;
  unit_cost: number;
  line_total: number;
}

export interface Purchase {
  id: number;
  purchase_number: string;
  division_id: number;
  division_name?: string;
  supplier_id: number;
  supplier_name?: string;
  invoice_reference: string;
  total_amount: number;
  amount_paid: number;
  balance_due: number;
  payment_status: 'paid' | 'partial' | 'unpaid';
  payment_method: PaymentMethod;
  notes: string;
  recorded_by: string;
  purchased_at: string;
  created_at: string;
  items?: PurchaseItem[];
}

export interface SupplierPayment {
  id: number;
  purchase_id: number;
  division_id: number;
  supplier_id: number;
  amount: number;
  payment_method: PaymentMethod;
  reference_code: string;
  notes: string;
  recorded_by: string;
  paid_at: string;
}

export interface InventoryMovement {
  id: number;
  product_id: number;
  product_name?: string;
  division_id: number | null;
  movement_type:
    | 'purchase'
    | 'sale'
    | 'refund'
    | 'adjustment'
    | 'waiter_issue'
    | 'waiter_return';
  quantity_delta: number;
  balance_after: number;
  unit_label: string;
  reference_type: string;
  reference_id: number | null;
  reason: string;
  recorded_by: string;
  created_at: string;
}

export interface SaleItem {
  id: number;
  sale_id: number;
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
}

export interface PaymentRecord {
  id: number;
  division_id: number;
  sale_id: number | null;
  waiter_collection_id: number | null;
  payment_method: PaymentMethod;
  amount: number;
  reference_code: string;
  recorded_by: string;
  created_at: string;
}

export interface Sale {
  id: number;
  receipt_number: string;
  idempotency_key: string | null;
  division_id: number;
  division_code?: DivisionCode;
  division_name?: string;
  waiter_id: number | null;
  waiter_name?: string | null;
  subtotal: number;
  discount_amount: number;
  tax_rate: number;
  tax_amount: number;
  total_amount: number;
  amount_paid: number;
  balance_due: number;
  payment_status: 'paid' | 'partial' | 'credit';
  status: 'completed' | 'partially_refunded' | 'refunded' | 'adjusted';
  notes: string;
  cashier_name: string;
  created_by: number;
  created_at: string;
  items?: SaleItem[];
  payments?: PaymentRecord[];
  refunds?: Refund[];
}

export interface RefundItem {
  id: number;
  refund_id: number;
  sale_item_id: number;
  product_id: number;
  product_name?: string;
  quantity_refunded: number;
  base_stock_restored: number;
  refund_amount: number;
}

export interface Refund {
  id: number;
  refund_number: string;
  division_id: number;
  sale_id: number;
  total_refund_amount: number;
  refund_method: PaymentMethod;
  reason: string;
  restock_items: boolean;
  recorded_by: string;
  created_at: string;
  items?: RefundItem[];
}

export interface StaffMember {
  id: number;
  full_name: string;
  role: string;
  phone: string;
  email: string;
  active: boolean;
  created_at: string;
}

export interface Waiter {
  id: number;
  name: string;
  code: string;
  phone: string;
  active: boolean;
  created_at: string;
}

export interface WaiterOrderItem {
  id: number;
  waiter_order_id: number;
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
}

export interface WaiterCollection {
  id: number;
  division_id: number;
  waiter_id: number;
  waiter_order_id: number;
  amount: number;
  payment_method: PaymentMethod;
  reference_code: string;
  notes: string;
  recorded_by: string;
  collected_at: string;
}

export interface WaiterOrder {
  id: number;
  order_number: string;
  division_id: number;
  division_name?: string;
  waiter_id: number;
  waiter_name?: string;
  table_label: string;
  total_amount: number;
  amount_collected: number;
  balance_due: number;
  status: 'open' | 'partial' | 'settled' | 'returned';
  notes: string;
  recorded_by: string;
  created_at: string;
  items?: WaiterOrderItem[];
  collections?: WaiterCollection[];
}

export interface ExpenseCategory {
  id: number;
  name: string;
  description: string;
  active: boolean;
}

export interface Expense {
  id: number;
  division_id: number;
  division_name?: string;
  category_id: number | null;
  category_name: string;
  description: string;
  amount: number;
  expense_date: string;
  payment_method: PaymentMethod;
  responsible_person: string;
  reference_code: string;
  is_adjustment: boolean;
  adjustment_of_id: number | null;
  recorded_by: string;
  created_at: string;
}

export interface CashSession {
  id: number;
  division_id: number;
  division_name?: string;
  opening_balance: number;
  expected_closing: number | null;
  actual_closing: number | null;
  variance: number | null;
  status: 'open' | 'closed';
  notes: string;
  opened_by: string;
  closed_by: string | null;
  opened_at: string;
  closed_at: string | null;
}

export interface CashMovement {
  id: number;
  division_id: number;
  cash_session_id: number;
  movement_type:
    | 'opening'
    | 'cash_sale'
    | 'cash_expense'
    | 'withdrawal'
    | 'deposit'
    | 'refund'
    | 'waiter_cash';
  amount: number;
  description: string;
  reference_type: string;
  reference_id: number | null;
  recorded_by: string;
  created_at: string;
}

export interface Reconciliation {
  id: number;
  division_id: number;
  division_name?: string;
  cash_session_id: number;
  reconciliation_date: string;
  opening_cash: number;
  cash_sales: number;
  cash_expenses: number;
  cash_withdrawals: number;
  cash_deposits: number;
  cash_refunds: number;
  expected_cash: number;
  actual_cash: number;
  difference: number;
  notes: string;
  reconciled_by: string;
  created_at: string;
}

export interface FinancialAdjustment {
  id: number;
  division_id: number;
  target_type: 'sale' | 'expense' | 'purchase';
  target_id: number;
  adjustment_amount: number;
  reason: string;
  recorded_by: string;
  created_at: string;
}

export interface AuditLog {
  id: number;
  administrator_id: number | null;
  actor_name: string;
  division_id: number | null;
  action: string;
  entity_type: string;
  entity_id: number | null;
  details: Record<string, unknown>;
  ip_address: string;
  created_at: string;
}

export interface DashboardSummary {
  scope: DivisionScope;
  divisionName: string;
  salesToday: number;
  salesThisWeek: number;
  salesThisMonth: number;
  totalRevenue: number;
  totalRefunds: number;
  netSales: number;
  totalCogs: number;
  grossProfit: number;
  totalExpenses: number;
  netProfit: number;
  totalPurchases: number;
  inventoryValue: number;
  lowStockCount: number;
  lowStockProducts: Product[];
  outstandingSalesBalance: number;
  outstandingWaiterBalance: number;
  outstandingSupplierBalance: number;
  paymentBreakdown: Record<PaymentMethod, number>;
  recentSales: Sale[];
}
