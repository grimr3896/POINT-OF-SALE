import { getStore } from '../db/index.ts';
import type { Administrator, Product } from '../types/pos.ts';
import { assertNonNegative, assertPositive, round2, round4, toNum } from '../utils/money.ts';
import { generateReference } from '../utils/security.ts';

export interface ProductInput {
  sku?: string;
  name: string;
  image_url?: string;
  category_id?: number | null;
  supplier_id?: number | null;
  division_id?: number | null;
  is_bottle: boolean;
  unit_name?: string;
  bottle_volume_ml?: number;
  shot_volume_ml?: number;
  buying_price: number;
  selling_price: number;
  selling_price_shot?: number;
  initial_stock_units?: number; // For bottles: number of bottles; for standard items: unit count
  min_stock_units?: number;
  active?: boolean;
}

export function sanitizeProductImageUrl(raw?: string): string {
  const val = (raw || '').trim();
  if (!val) return '';
  if (val.startsWith('/')) {
    return val;
  }
  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return val;
    }
  } catch {
    // invalid URL
  }
  throw new Error('Product image URL must start with https://, http://, or /.');
}

function buildProductUnits(product: {
  is_bottle: boolean;
  unit_name: string;
  bottle_volume_ml: number;
  shot_volume_ml: number;
  selling_price: number;
  selling_price_shot: number;
}) {
  if (product.is_bottle) {
    const units: Array<{
      unit_type: 'unit' | 'bottle' | 'shot';
      unit_label: string;
      base_quantity: number;
      selling_price: number;
      active: boolean;
    }> = [
      {
        unit_type: 'bottle',
        unit_label: `Bottle (${product.bottle_volume_ml}ml)`,
        base_quantity: product.bottle_volume_ml,
        selling_price: product.selling_price,
        active: true,
      },
    ];
    if (product.shot_volume_ml > 0 && product.selling_price_shot >= 0) {
      units.push({
        unit_type: 'shot',
        unit_label: `Shot (${product.shot_volume_ml}ml)`,
        base_quantity: product.shot_volume_ml,
        selling_price: product.selling_price_shot,
        active: true,
      });
    }
    return units;
  }

  return [
    {
      unit_type: 'unit' as const,
      unit_label: product.unit_name || 'unit',
      base_quantity: 1,
      selling_price: product.selling_price,
      active: true,
    },
  ];
}

export async function createProductService(
  input: ProductInput,
  admin: Administrator,
  ip: string,
): Promise<Product> {
  const name = (input.name || '').trim();
  if (!name) throw new Error('Product name is required.');

  const isBottle = Boolean(input.is_bottle);
  const buyingPrice = assertNonNegative(round2(toNum(input.buying_price)), 'Buying price');
  const sellingPrice = assertNonNegative(round2(toNum(input.selling_price)), 'Selling price');

  let bottleVol = 0;
  let shotVol = 0;
  let sellingPriceShot = 0;
  let baseStock = 0;
  let minStockBase = 0;
  const initialUnits = assertNonNegative(toNum(input.initial_stock_units, 0), 'Initial stock');
  const minUnits = assertNonNegative(toNum(input.min_stock_units, 0), 'Minimum stock level');

  if (isBottle) {
    bottleVol = assertPositive(round4(toNum(input.bottle_volume_ml)), 'Bottle volume (ml)');
    shotVol = assertPositive(round4(toNum(input.shot_volume_ml)), 'Shot volume (ml)');
    if (shotVol > bottleVol) {
      throw new Error('Shot volume cannot exceed bottle volume.');
    }
    sellingPriceShot = assertNonNegative(
      round2(toNum(input.selling_price_shot)),
      'Selling price per shot',
    );
    baseStock = round4(initialUnits * bottleVol);
    minStockBase = round4(minUnits * bottleVol);
  } else {
    baseStock = round4(initialUnits);
    minStockBase = round4(minUnits);
  }

  const sku = (input.sku || '').trim() || generateReference('SKU');
  const unitName = isBottle ? 'bottle' : (input.unit_name || 'unit').trim() || 'unit';
  const imageUrl = sanitizeProductImageUrl(input.image_url);

  const divisionId = input.division_id ? Number(input.division_id) : 1;

  return getStore().withTransaction(async (tx) => {
    const div = await tx.getDivisionById(divisionId);
    if (!div) throw new Error('Selected business owner (Admin 1 / Admin 2) was not found.');

    const created = await tx.createProduct({
      sku,
      name,
      image_url: imageUrl,
      category_id: input.category_id ?? null,
      supplier_id: input.supplier_id ?? null,
      division_id: div.id,
      is_bottle: isBottle,
      unit_name: unitName,
      bottle_volume_ml: bottleVol,
      shot_volume_ml: shotVol,
      buying_price: buyingPrice,
      selling_price: sellingPrice,
      selling_price_shot: sellingPriceShot,
      stock_quantity: baseStock,
      min_stock_level: minStockBase,
    });

    await tx.upsertProductUnits(
      created.id,
      buildProductUnits({
        is_bottle: isBottle,
        unit_name: unitName,
        bottle_volume_ml: bottleVol,
        shot_volume_ml: shotVol,
        selling_price: sellingPrice,
        selling_price_shot: sellingPriceShot,
      }),
    );

    if (baseStock > 0) {
      await tx.insertInventoryMovement({
        product_id: created.id,
        division_id: div.id,
        movement_type: 'adjustment',
        quantity_delta: baseStock,
        balance_after: baseStock,
        unit_label: isBottle ? 'ml' : unitName,
        reference_type: 'product_init',
        reference_id: created.id,
        reason: 'Initial stock balance on product creation',
        recorded_by: admin.full_name,
      });
    }

    await tx.insertAuditLog({
      administrator_id: admin.id,
      actor_name: admin.full_name,
      division_id: div.id,
      action: 'PRODUCT_CREATED',
      entity_type: 'product',
      entity_id: created.id,
      details: {
        sku: created.sku,
        name: created.name,
        owner: div.name,
        is_bottle: isBottle,
        baseStock,
      },
      ip_address: ip,
    });

    return (await tx.getProductById(created.id))!;
  });
}

export async function updateProductService(
  productId: number,
  input: Partial<ProductInput>,
  admin: Administrator,
  ip: string,
): Promise<Product> {
  return getStore().withTransaction(async (tx) => {
    const existing = await tx.getProductById(productId, true);
    if (!existing) throw new Error('Product not found.');

    const name = input.name !== undefined ? input.name.trim() : existing.name;
    if (!name) throw new Error('Product name cannot be empty.');

    const isBottle = input.is_bottle !== undefined ? Boolean(input.is_bottle) : existing.is_bottle;
    const buyingPrice =
      input.buying_price !== undefined
        ? assertNonNegative(round2(toNum(input.buying_price)), 'Buying price')
        : existing.buying_price;
    const sellingPrice =
      input.selling_price !== undefined
        ? assertNonNegative(round2(toNum(input.selling_price)), 'Selling price')
        : existing.selling_price;

    let bottleVol = existing.bottle_volume_ml;
    let shotVol = existing.shot_volume_ml;
    let sellingPriceShot = existing.selling_price_shot;
    let minStockBase = existing.min_stock_level;

    if (isBottle) {
      bottleVol =
        input.bottle_volume_ml !== undefined
          ? assertPositive(round4(toNum(input.bottle_volume_ml)), 'Bottle volume (ml)')
          : assertPositive(existing.bottle_volume_ml, 'Bottle volume (ml)');
      shotVol =
        input.shot_volume_ml !== undefined
          ? assertPositive(round4(toNum(input.shot_volume_ml)), 'Shot volume (ml)')
          : assertPositive(existing.shot_volume_ml, 'Shot volume (ml)');
      if (shotVol > bottleVol) throw new Error('Shot volume cannot exceed bottle volume.');
      sellingPriceShot =
        input.selling_price_shot !== undefined
          ? assertNonNegative(round2(toNum(input.selling_price_shot)), 'Shot selling price')
          : existing.selling_price_shot;
      if (input.min_stock_units !== undefined) {
        minStockBase = round4(
          assertNonNegative(toNum(input.min_stock_units), 'Minimum stock') * bottleVol,
        );
      }
    } else {
      bottleVol = 0;
      shotVol = 0;
      sellingPriceShot = 0;
      if (input.min_stock_units !== undefined) {
        minStockBase = round4(assertNonNegative(toNum(input.min_stock_units), 'Minimum stock'));
      }
    }

    const unitName = isBottle
      ? 'bottle'
      : input.unit_name !== undefined
        ? input.unit_name.trim() || 'unit'
        : existing.unit_name;

    const imageUrl =
      input.image_url !== undefined ? sanitizeProductImageUrl(input.image_url) : existing.image_url;

    const nextDivisionId =
      input.division_id !== undefined
        ? Number(input.division_id) || 1
        : (existing.division_id ?? 1);
    const divCheck = await tx.getDivisionById(nextDivisionId);
    if (!divCheck) throw new Error('Selected business owner (Admin 1 / Admin 2) was not found.');

    const updated = await tx.updateProduct(productId, {
      sku: input.sku !== undefined ? input.sku.trim() || existing.sku : existing.sku,
      name,
      image_url: imageUrl,
      category_id: input.category_id !== undefined ? input.category_id : existing.category_id,
      supplier_id: input.supplier_id !== undefined ? input.supplier_id : existing.supplier_id,
      division_id: divCheck.id,
      is_bottle: isBottle,
      unit_name: unitName,
      bottle_volume_ml: bottleVol,
      shot_volume_ml: shotVol,
      buying_price: buyingPrice,
      selling_price: sellingPrice,
      selling_price_shot: sellingPriceShot,
      min_stock_level: minStockBase,
      active: input.active !== undefined ? Boolean(input.active) : existing.active,
    });

    await tx.upsertProductUnits(
      productId,
      buildProductUnits({
        is_bottle: isBottle,
        unit_name: unitName,
        bottle_volume_ml: bottleVol,
        shot_volume_ml: shotVol,
        selling_price: sellingPrice,
        selling_price_shot: sellingPriceShot,
      }),
    );

    await tx.insertAuditLog({
      administrator_id: admin.id,
      actor_name: admin.full_name,
      division_id: updated.division_id,
      action: 'PRODUCT_UPDATED',
      entity_type: 'product',
      entity_id: productId,
      details: { name: updated.name, active: updated.active },
      ip_address: ip,
    });

    return (await tx.getProductById(productId))!;
  });
}

export async function deleteProductService(
  productId: number,
  admin: Administrator,
  ip: string,
): Promise<void> {
  if (!Number.isInteger(productId) || productId <= 0) {
    throw new Error('Invalid product ID.');
  }

  await getStore().withTransaction(async (tx) => {
    const existing = await tx.getProductById(productId, true);
    if (!existing) throw new Error('Product not found.');

    await tx.deleteProduct(productId);
    await tx.insertAuditLog({
      administrator_id: admin.id,
      actor_name: admin.full_name,
      division_id: existing.division_id,
      action: 'PRODUCT_DELETED',
      entity_type: 'product',
      entity_id: productId,
      details: { name: existing.name, sku: existing.sku },
      ip_address: ip,
    });
  });
}

export async function adjustProductStockService(
  input: {
    product_id: number;
    adjustment_units: number; // positive or negative; in bottles if bottle_mode === 'bottles', ml if 'ml', else units
    unit_mode?: 'units' | 'bottles' | 'ml';
    division_id?: number | null;
    reason: string;
  },
  admin: Administrator,
  ip: string,
): Promise<Product> {
  const reason = (input.reason || '').trim();
  if (!reason) throw new Error('A reason is required for stock adjustments.');

  const adj = toNum(input.adjustment_units);
  if (!Number.isFinite(adj) || adj === 0) {
    throw new Error('Adjustment quantity must be non-zero.');
  }

  return getStore().withTransaction(async (tx) => {
    const product = await tx.getProductById(input.product_id, true);
    if (!product) throw new Error('Product not found.');

    let baseDelta = adj;
    if (product.is_bottle) {
      if (input.unit_mode === 'ml') {
        baseDelta = round4(adj);
      } else {
        // Default bottles
        baseDelta = round4(adj * product.bottle_volume_ml);
      }
    } else {
      baseDelta = round4(adj);
    }

    const newBalance = round4(product.stock_quantity + baseDelta);
    if (newBalance < 0) {
      throw new Error(
        `Stock adjustment rejected: ${product.name} only has ${product.stock_quantity}${product.is_bottle ? 'ml' : ` ${product.unit_name}`} available.`,
      );
    }

    await tx.updateProductStock(product.id, newBalance);
    await tx.insertInventoryMovement({
      product_id: product.id,
      division_id: input.division_id ?? product.division_id ?? null,
      movement_type: 'adjustment',
      quantity_delta: baseDelta,
      balance_after: newBalance,
      unit_label: product.is_bottle ? 'ml' : product.unit_name,
      reference_type: 'manual_adjustment',
      reference_id: product.id,
      reason,
      recorded_by: admin.full_name,
    });

    await tx.insertAuditLog({
      administrator_id: admin.id,
      actor_name: admin.full_name,
      division_id: input.division_id ?? product.division_id ?? null,
      action: 'STOCK_ADJUSTED',
      entity_type: 'product',
      entity_id: product.id,
      details: {
        product: product.name,
        baseDelta,
        previousStock: product.stock_quantity,
        newBalance,
        reason,
      },
      ip_address: ip,
    });

    return (await tx.getProductById(product.id))!;
  });
}
