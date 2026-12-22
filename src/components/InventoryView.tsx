import React, { useEffect, useState } from 'react';
import { Edit2, GlassWater, Plus, Power, SlidersHorizontal } from 'lucide-react';
import { apiFetch, formatDateTime, formatMoney } from '../lib/api.ts';
import type {
  BusinessDivision,
  Category,
  InventoryMovement,
  Product,
  Supplier,
  SystemSettings,
} from '../types/pos.ts';

interface InventoryViewProps {
  settings: SystemSettings;
}

export default function InventoryView({ settings }: InventoryViewProps) {
  const [tab, setTab] = useState<'products' | 'categories' | 'movements'>('products');
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [divisions, setDivisions] = useState<BusinessDivision[]>([]);
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [brokenImages, setBrokenImages] = useState<Record<number, boolean>>({});
  const [search, setSearch] = useState('');
  const [ownerFilter, setOwnerFilter] = useState<string>('all');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Product modal
  const [showProductModal, setShowProductModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [divisionId, setDivisionId] = useState('1');
  const [isBottle, setIsBottle] = useState(false);
  const [unitName, setUnitName] = useState('bottle');
  const [bottleVolume, setBottleVolume] = useState('750');
  const [shotVolume, setShotVolume] = useState('30');
  const [buyingPrice, setBuyingPrice] = useState('0');
  const [sellingPrice, setSellingPrice] = useState('0');
  const [sellingPriceShot, setSellingPriceShot] = useState('0');
  const [initialStock, setInitialStock] = useState('0');
  const [minStock, setMinStock] = useState('2');

  // Stock adjustment modal
  const [adjustTarget, setAdjustTarget] = useState<Product | null>(null);
  const [adjustDelta, setAdjustDelta] = useState('');
  const [adjustUnitMode, setAdjustUnitMode] = useState<'bottles' | 'ml' | 'units'>('bottles');
  const [adjustReason, setAdjustReason] = useState('');

  // Category form
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');

  const sym = settings.currency_symbol || 'KES';

  async function loadAll() {
    try {
      const [pRes, cRes, sRes, dRes, mRes] = await Promise.all([
        apiFetch<{ products: Product[] }>('/api/products?includeInactive=true'),
        apiFetch<{ categories: Category[] }>('/api/categories'),
        apiFetch<{ suppliers: Supplier[] }>('/api/suppliers'),
        apiFetch<{ divisions: BusinessDivision[] }>('/api/divisions'),
        apiFetch<{ movements: InventoryMovement[] }>('/api/inventory-movements'),
      ]);
      setProducts(pRes.products);
      setCategories(cRes.categories);
      setSuppliers(sRes.suppliers);
      setDivisions(dRes.divisions);
      setMovements(mRes.movements);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load inventory.');
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  function openNewProduct() {
    setEditingProduct(null);
    setSku('');
    setName('');
    setImageUrl('');
    setCategoryId(categories[0] ? String(categories[0].id) : '');
    setSupplierId('');
    setDivisionId(divisions[0] ? String(divisions[0].id) : '1');
    setIsBottle(false);
    setUnitName('bottle');
    setBottleVolume('750');
    setShotVolume('30');
    setBuyingPrice('');
    setSellingPrice('');
    setSellingPriceShot('');
    setInitialStock('0');
    setMinStock('2');
    setShowProductModal(true);
  }

  function openEditProduct(p: Product) {
    setEditingProduct(p);
    setSku(p.sku);
    setName(p.name);
    setImageUrl(p.image_url || '');
    setCategoryId(p.category_id ? String(p.category_id) : '');
    setSupplierId(p.supplier_id ? String(p.supplier_id) : '');
    setDivisionId(String(p.division_id ?? divisions[0]?.id ?? 1));
    setIsBottle(p.is_bottle);
    setUnitName(p.unit_name);
    setBottleVolume(String(p.bottle_volume_ml || 750));
    setShotVolume(String(p.shot_volume_ml || 30));
    setBuyingPrice(String(p.buying_price));
    setSellingPrice(String(p.selling_price));
    setSellingPriceShot(String(p.selling_price_shot));
    setMinStock(
      p.is_bottle && p.bottle_volume_ml > 0
        ? String(Math.round((p.min_stock_level / p.bottle_volume_ml) * 100) / 100)
        : String(p.min_stock_level),
    );
    setShowProductModal(true);
  }

  async function handleSaveProduct(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      const payload = {
        sku: sku.trim() || undefined,
        name: name.trim(),
        image_url: imageUrl.trim(),
        category_id: categoryId ? Number(categoryId) : null,
        supplier_id: supplierId ? Number(supplierId) : null,
        division_id: divisionId ? Number(divisionId) : 1,
        is_bottle: isBottle,
        unit_name: unitName.trim() || 'bottle',
        bottle_volume_ml: isBottle ? Number(bottleVolume) : 0,
        shot_volume_ml: isBottle ? Number(shotVolume) : 0,
        buying_price: Number(buyingPrice) || 0,
        selling_price: Number(sellingPrice) || 0,
        selling_price_shot: isBottle ? Number(sellingPriceShot) || 0 : 0,
        initial_stock_units: editingProduct ? undefined : Number(initialStock) || 0,
        min_stock_units: Number(minStock) || 0,
      };

      if (editingProduct) {
        await apiFetch(`/api/products/${editingProduct.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setSuccess(`Updated product "${payload.name}".`);
      } else {
        await apiFetch('/api/products', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setSuccess(`Created product "${payload.name}".`);
      }
      setShowProductModal(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save product.');
    }
  }

  async function toggleProductStatus(p: Product) {
    setError('');
    setSuccess('');
    const nextActive = !p.active;
    const action = nextActive ? 'reactivate' : 'deactivate';
    const confirmed = window.confirm(
      nextActive
        ? `Reactivate "${p.name}"? It will become available for sale in the POS again.`
        : `Deactivate "${p.name}"? It will immediately be removed from the POS and cannot be sold or issued to waiters. Its stock and history will be preserved.`,
    );
    if (!confirmed) return;
    try {
      await apiFetch(`/api/products/${p.id}`, {
        method: 'PUT',
        body: JSON.stringify({ active: nextActive }),
      });
      setSuccess(`${nextActive ? 'Reactivated' : 'Deactivated'} product "${p.name}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${action} product.`);
    }
  }

  async function handleStockAdjustment(e: React.FormEvent) {
    e.preventDefault();
    if (!adjustTarget) return;
    setError('');
    setSuccess('');
    try {
      await apiFetch(`/api/products/${adjustTarget.id}/adjust-stock`, {
        method: 'POST',
        body: JSON.stringify({
          adjustment_units: Number(adjustDelta),
          unit_mode: adjustTarget.is_bottle ? adjustUnitMode : 'units',
          division_id: adjustTarget.division_id ?? 1,
          reason: adjustReason,
        }),
      });
      setAdjustTarget(null);
      setAdjustDelta('');
      setAdjustReason('');
      setSuccess('Stock adjustment recorded.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Stock adjustment failed.');
    }
  }

  async function handleCreateCategory(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/categories', {
        method: 'POST',
        body: JSON.stringify({ name: catName, description: catDesc }),
      });
      setCatName('');
      setCatDesc('');
      setSuccess('Category created.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create category.');
    }
  }

  const theoreticalShots =
    isBottle && Number(bottleVolume) > 0 && Number(shotVolume) > 0
      ? Math.floor(Number(bottleVolume) / Number(shotVolume))
      : 0;

  const getDivisionLabel = (divId: number | null, divName?: string) => {
    if (divName) return divName;
    const found = divisions.find((d) => d.id === (divId ?? 1));
    return found?.name || ((divId ?? 1) === 2 ? 'Admin 2' : 'Admin 1');
  };

  const filteredProducts = products.filter((p) => {
    if (ownerFilter !== 'all' && String(p.division_id ?? 1) !== ownerFilter) {
      return false;
    }
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.sku.toLowerCase().includes(q) ||
      (p.category_name || '').toLowerCase().includes(q) ||
      getDivisionLabel(p.division_id, p.division_name).toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            Products & Inventory
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Drink catalog with product image URLs, bottle/shot tracking, and stock movements
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            {(['products', 'categories', 'movements'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md capitalize cursor-pointer ${
                  tab === t ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={openNewProduct}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add Product
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
          {error}
        </div>
      )}
      {success && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-800">
          {success}
        </div>
      )}

      {tab === 'products' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter drinks by name, SKU, or category (Beer, Wine, Gin, Whiskey)..."
              className="w-full max-w-md px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs font-medium text-slate-500 mr-1">Owner:</span>
              <button
                type="button"
                onClick={() => setOwnerFilter('all')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                  ownerFilter === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                All ({products.length})
              </button>
              {divisions.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setOwnerFilter(String(d.id))}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                    ownerFilter === String(d.id)
                      ? 'bg-teal-700 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {d.name} ({products.filter((p) => (p.division_id ?? 1) === d.id).length})
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left py-3 px-4 font-medium">Product / SKU</th>
                    <th className="text-left py-3 px-4 font-medium">Owner / Business</th>
                    <th className="text-left py-3 px-4 font-medium">Category</th>
                    <th className="text-right py-3 px-4 font-medium">Buying</th>
                    <th className="text-right py-3 px-4 font-medium">Selling</th>
                    <th className="text-right py-3 px-4 font-medium">Current Stock</th>
                    <th className="text-left py-3 px-4 font-medium">Status</th>
                    <th className="text-right py-3 px-4 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredProducts.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        No products match the selected filter.
                      </td>
                    </tr>
                  ) : (
                    filteredProducts.map((p) => {
                      const low = p.stock_quantity <= p.min_stock_level;
                      const showThumb = Boolean(p.image_url) && !brokenImages[p.id];
                      return (
                        <tr key={p.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-3">
                              <div className="w-11 h-11 rounded-md bg-slate-100 border border-slate-200 overflow-hidden shrink-0 flex items-center justify-center">
                                {showThumb ? (
                                  <img
                                    src={p.image_url}
                                    alt={p.name}
                                    referrerPolicy="no-referrer"
                                    onError={() =>
                                      setBrokenImages((prev) => ({ ...prev, [p.id]: true }))
                                    }
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <GlassWater className="w-4 h-4 text-slate-400" />
                                )}
                              </div>
                              <div>
                                <div className="font-semibold text-slate-900">{p.name}</div>
                                <div className="text-xs text-slate-500 font-mono">
                                  {p.sku}
                                  {p.is_bottle
                                    ? ` · ${p.bottle_volume_ml}ml btl / ${p.shot_volume_ml}ml shot`
                                    : ` · ${p.unit_name}`}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4 text-xs font-semibold text-slate-800">
                            {getDivisionLabel(p.division_id, p.division_name)}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600">
                            {p.category_name || '-'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                            {formatMoney(p.buying_price, sym)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                            <div>{formatMoney(p.selling_price, sym)}</div>
                            {p.is_bottle && (
                              <div className="text-slate-500">
                                Shot/Glass: {formatMoney(p.selling_price_shot, sym)}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                            <div className={low ? 'text-red-700 font-semibold' : 'text-slate-900'}>
                              {p.is_bottle
                                ? `${Number(p.available_bottles ?? (p.stock_quantity / Math.max(p.bottle_volume_ml, 1))).toFixed(2).replace(/\\.?0+$/, '')} bottles equivalent`
                                : `${p.stock_quantity} ${p.unit_name}`}
                            </div>
                            {p.is_bottle && (
                              <div className="text-slate-500">
                                {(p.remaining_open_bottle_ml ?? 0) > 0
                                  ? `+${p.remaining_open_bottle_ml}ml in open bottle · `
                                  : ''}
                                {p.available_shots} shots available
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-xs">
                            <span
                              className={
                                p.active ? 'text-emerald-700 font-medium' : 'text-slate-400'
                              }
                            >
                              {p.active ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                setAdjustTarget(p);
                                setAdjustUnitMode(p.is_bottle ? 'bottles' : 'units');
                              }}
                              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                            >
                              <SlidersHorizontal className="w-3 h-3" />
                              Adjust
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditProduct(p)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:underline cursor-pointer"
                            >
                              <Edit2 className="w-3 h-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleProductStatus(p)}
                              className={`inline-flex items-center gap-1 text-xs font-medium hover:underline cursor-pointer ${p.active ? 'text-amber-700' : 'text-emerald-700'}`}
                            >
                              <Power className="w-3 h-3" />
                              {p.active ? 'Deactivate' : 'Activate'}
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'categories' && (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
          <form
            onSubmit={handleCreateCategory}
            className="md:col-span-4 bg-white border border-slate-200 rounded-lg p-5 space-y-3 self-start"
          >
            <h3 className="text-sm font-semibold text-slate-900">New Product Category</h3>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Category Name</label>
              <input
                type="text"
                required
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="e.g. Beer, Wine, Gin, Whiskey"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
              <input
                type="text"
                value={catDesc}
                onChange={(e) => setCatDesc(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2 px-4 bg-teal-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              Add Category
            </button>
          </form>

          <div className="md:col-span-8 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left py-3 px-4 font-medium">Name</th>
                  <th className="text-left py-3 px-4 font-medium">Description</th>
                  <th className="text-left py-3 px-4 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {categories.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-slate-500">
                      No categories yet.
                    </td>
                  </tr>
                ) : (
                  categories.map((c) => (
                    <tr key={c.id}>
                      <td className="py-3 px-4 font-medium text-slate-900">{c.name}</td>
                      <td className="py-3 px-4 text-xs text-slate-600">{c.description || '-'}</td>
                      <td className="py-3 px-4 text-xs text-emerald-700">
                        {c.active ? 'Active' : 'Inactive'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'movements' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left py-3 px-4 font-medium">Timestamp</th>
                  <th className="text-left py-3 px-4 font-medium">Product</th>
                  <th className="text-left py-3 px-4 font-medium">Type</th>
                  <th className="text-right py-3 px-4 font-medium">Change</th>
                  <th className="text-right py-3 px-4 font-medium">Balance After</th>
                  <th className="text-left py-3 px-4 font-medium">Reason</th>
                  <th className="text-left py-3 px-4 font-medium">By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movements.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      No stock movements logged yet.
                    </td>
                  </tr>
                ) : (
                  movements.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 text-xs text-slate-500 whitespace-nowrap">
                        {formatDateTime(m.created_at)}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-900">
                        {m.product_name || m.product_id}
                      </td>
                      <td className="py-2.5 px-4 text-xs capitalize">
                        {m.movement_type.replace('_', ' ')}
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono tabular-nums text-xs font-semibold ${
                          m.quantity_delta >= 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {m.quantity_delta >= 0 ? `+${m.quantity_delta}` : m.quantity_delta}{' '}
                        {m.unit_label}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs">
                        {m.balance_after} {m.unit_label}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600">{m.reason}</td>
                      <td className="py-2.5 px-4 text-xs text-slate-500">{m.recorded_by}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add/Edit Product Modal */}
      {showProductModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveProduct}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-xl p-6 space-y-4 my-8"
          >
            <h3 className="text-base font-bold text-slate-900">
              {editingProduct ? `Edit Product · ${editingProduct.name}` : 'Add New Product'}
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Product Name *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  SKU (Auto if blank)
                </label>
                <input
                  type="text"
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                <select
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Uncategorized</option>
                  {categories.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Primary Supplier
                </label>
                <select
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">None</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Business / Product Owner *
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(divisions.length > 0
                    ? divisions
                    : [
                        { id: 1, name: 'Admin 1', code: 'A' },
                        { id: 2, name: 'Admin 2', code: 'B' },
                      ]
                  ).map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setDivisionId(String(d.id))}
                      className={`py-2 px-3 text-xs font-semibold rounded-lg border cursor-pointer transition-colors ${
                        divisionId === String(d.id)
                          ? 'bg-teal-700 border-teal-700 text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {d.name}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Product Image URL
              </label>
              <div className="flex items-center gap-3">
                <input
                  type="text"
                  value={imageUrl}
                  onChange={(e) => setImageUrl(e.target.value)}
                  placeholder="https://example.com/bottle.jpg or /src/assets/images/..."
                  className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
                {imageUrl.trim() && (
                  <div className="w-11 h-11 rounded-md border border-slate-200 overflow-hidden bg-slate-100 shrink-0 flex items-center justify-center">
                    <img
                      src={imageUrl.trim()}
                      alt="Preview"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}
              </div>
            </div>

            <div className="pt-1">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isBottle}
                  onChange={(e) => setIsBottle(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Sold by Bottle & Individual Shots / Glasses (ml)
              </label>
            </div>

            {isBottle ? (
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Bottle Vol (ml)
                    </label>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      required
                      value={bottleVolume}
                      onChange={(e) => setBottleVolume(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Shot/Glass Vol (ml)
                    </label>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      required
                      value={shotVolume}
                      onChange={(e) => setShotVolume(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Price / Bottle
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      required
                      value={sellingPrice}
                      onChange={(e) => setSellingPrice(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Price / Shot
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      required
                      value={sellingPriceShot}
                      onChange={(e) => setSellingPriceShot(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md font-mono tabular-nums"
                    />
                  </div>
                </div>
                <div className="text-xs text-teal-800 font-medium">
                  Calculated Yield: {theoreticalShots} pours per bottle ({bottleVolume || 0}ml /{' '}
                  {shotVolume || 0}ml)
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Unit Name</label>
                  <input
                    type="text"
                    value={unitName}
                    onChange={(e) => setUnitName(e.target.value)}
                    placeholder="e.g. bottle, can"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Selling Price ({sym})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={sellingPrice}
                    onChange={(e) => setSellingPrice(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Buying Cost ({isBottle ? 'per bottle' : `per ${unitName}`})
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={buyingPrice}
                  onChange={(e) => setBuyingPrice(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                />
              </div>
              {!editingProduct && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Opening Stock ({isBottle ? 'bottles' : unitName})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={initialStock}
                    onChange={(e) => setInitialStock(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Min Stock Alert ({isBottle ? 'bottles' : unitName})
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={minStock}
                  onChange={(e) => setMinStock(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowProductModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-lg cursor-pointer"
              >
                {editingProduct ? 'Save Changes' : 'Create Product'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Stock Adjustment Modal */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleStockAdjustment}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              Adjust Stock · {adjustTarget.name}
            </h3>
            <p className="text-xs text-slate-500 font-mono">
              Current Stock:{' '}
              {adjustTarget.is_bottle
                ? `${adjustTarget.available_bottles} bottles (${adjustTarget.stock_quantity}ml)`
                : `${adjustTarget.stock_quantity} ${adjustTarget.unit_name}`}
            </p>
            {adjustTarget.is_bottle && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Adjustment Unit
                </label>
                <select
                  value={adjustUnitMode}
                  onChange={(e) => setAdjustUnitMode(e.target.value as 'bottles' | 'ml')}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="bottles">
                    Complete Bottles ({adjustTarget.bottle_volume_ml}ml each)
                  </option>
                  <option value="ml">Milliliters (ml)</option>
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Quantity Change (positive to add, negative to deduct)
              </label>
              <input
                type="number"
                step="0.01"
                required
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(e.target.value)}
                placeholder="e.g. 5 or -1"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Reason (Required)
              </label>
              <input
                type="text"
                required
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="e.g. Breakage, Physical stock count variance"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-lg cursor-pointer"
              >
                Apply Adjustment
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
