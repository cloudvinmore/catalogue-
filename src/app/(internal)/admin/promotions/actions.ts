'use server';

import { revalidatePath, revalidateTag } from 'next/cache';
import { z } from 'zod';
import { canManagePromotions } from '@/lib/auth/permissions';
import { authorizePermission } from '@/lib/auth/session';
import { dbMessage } from '@/lib/db-messages';
import { PROMO_CATALOGUE_CACHE_TAG } from '@/lib/global-cache';
import { loadPromoLedger } from '@/lib/promo';
import { normalizePromoSettings, type PromoLedgerEntry, type PromoSettings } from '@/lib/promo-shared';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';

const uuid = z.string().uuid();
const PROMO_MANAGER_ONLY = 'Only the owner and product managers can manage Promotions.';

function revalidateAllPromoPaths(productId?: string) {
  revalidateTag(PROMO_CATALOGUE_CACHE_TAG);
  for (const path of [
    '/',
    '/catalogue',
    '/promotions',
    '/dealer',
    '/dealer/catalogue',
    '/dealer/promotions',
    '/kiosk',
    '/admin',
    '/admin/products',
    '/admin/promotions',
  ]) {
    revalidatePath(path);
  }
  if (productId) {
    revalidatePath(`/products/${productId}`);
    revalidatePath(`/admin/products/${productId}`);
    revalidatePath(`/dealer/products/${productId}`);
  }
}

const singlePromoSchema = z.object({
  productId: uuid,
  isPromo: z.boolean(),
  displayFloor: z.boolean().optional(),
  variantStocks: z.record(uuid, z.number().int().min(0).max(99999)).optional(),
  note: z.string().trim().max(300).optional(),
});

export type PromoSaveResult = {
  productId: string;
  isPromo: boolean;
  displayFloor: boolean;
  totalStock: number;
  variantStocks: Record<string, number>;
};

/**
 * Atomically updates a single product's Promotions status, G3 display floor flag, and per-colour fixed stock counts.
 * Strictly restricted to Owner (`super_admin`) and Managers (`manager` with `manage_products`).
 */
export async function savePromoProductAction(input: unknown): Promise<ActionResult<PromoSaveResult>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  if (!canManagePromotions(auth.profile)) return { ok: false, error: PROMO_MANAGER_ONLY };

  const parsed = singlePromoSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the stock counts.' };
  const { productId, isPromo, displayFloor, variantStocks, note } = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('admin_set_promo_product', {
    p_product_id: productId,
    p_is_promo: isPromo,
    p_variant_stocks: variantStocks ?? null,
    p_note: note || null,
    p_display_floor: displayFloor ?? null,
  });
  if (error) return { ok: false, error: dbMessage(error, 'Unable to update Promotions stock. Please try again.') };

  const row = (data ?? {}) as {
    product_id?: string;
    is_promo?: boolean;
    promo_display_floor?: boolean;
    total_stock?: number;
    variants?: { id: string; promo_stock: number | null }[];
  };
  const nextMap: Record<string, number> = {};
  for (const v of row.variants ?? []) nextMap[v.id] = Math.max(0, Number(v.promo_stock ?? 0));

  revalidateAllPromoPaths(productId);
  return {
    ok: true,
    data: {
      productId: row.product_id ?? productId,
      isPromo: row.is_promo === true,
      displayFloor: row.promo_display_floor !== false,
      totalStock: Math.max(0, Number(row.total_stock ?? 0)),
      variantStocks: nextMap,
    },
  };
}

const bulkMoveSchema = z.object({
  items: z
    .array(
      z.object({
        productId: uuid,
        displayFloor: z.boolean().default(true),
        variantStocks: z.record(uuid, z.number().int().min(0).max(99999)),
      }),
    )
    .min(1, 'Select at least one product.')
    .max(50, 'Add up to 50 products at a time.'),
  note: z.string().trim().max(300).optional(),
});

export type BulkPromoMoveResult = {
  moved: PromoSaveResult[];
  failed: { productId: string; reason: string }[];
};

/**
 * Moves one or many regular products into Promotions with their exact per-colour fixed stock counts,
 * atomically removing them from `/catalogue` and `/dealer/catalogue` and logging every initial stock count.
 */
export async function bulkMoveToPromotionsAction(input: unknown): Promise<ActionResult<BulkPromoMoveResult>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  if (!canManagePromotions(auth.profile)) return { ok: false, error: PROMO_MANAGER_ONLY };

  const parsed = bulkMoveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the selected products and quantities.' };

  const supabase = await createClient();
  const moved: PromoSaveResult[] = [];
  const failed: { productId: string; reason: string }[] = [];

  for (const item of parsed.data.items) {
    const { data, error } = await supabase.rpc('admin_set_promo_product', {
      p_product_id: item.productId,
      p_is_promo: true,
      p_variant_stocks: item.variantStocks,
      p_note: parsed.data.note || 'Added to Promotions',
      p_display_floor: item.displayFloor,
    });
    if (error) {
      failed.push({ productId: item.productId, reason: dbMessage(error, 'Unable to move this product.') });
      continue;
    }
    const row = (data ?? {}) as {
      product_id?: string;
      is_promo?: boolean;
      promo_display_floor?: boolean;
      total_stock?: number;
      variants?: { id: string; promo_stock: number | null }[];
    };
    const nextMap: Record<string, number> = {};
    for (const v of row.variants ?? []) nextMap[v.id] = Math.max(0, Number(v.promo_stock ?? 0));
    moved.push({
      productId: row.product_id ?? item.productId,
      isPromo: row.is_promo === true,
      displayFloor: row.promo_display_floor !== false,
      totalStock: Math.max(0, Number(row.total_stock ?? 0)),
      variantStocks: nextMap,
    });
  }

  if (moved.length) revalidateAllPromoPaths();
  return { ok: true, data: { moved, failed } };
}

const promoSettingsSchema = z.object({
  enabled: z.boolean(),
  title: z.string().trim().min(1, 'Enter a section title.').max(40, 'Keep the title under 40 characters.'),
  starts_at: z.string().nullable().optional(),
  ends_at: z.string().nullable().optional(),
  dealer_visible: z.boolean(),
  show_dealer_promo_count: z.boolean().optional(),
  deduct_on: z.enum(['draft', 'issued']),
});

/** Saves `app_settings.promo_catalogue` (Owner & manage_products managers; dealer stock count switch is Owner-only). */
export async function savePromoCampaignSettingsAction(input: unknown): Promise<ActionResult<PromoSettings>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  if (!canManagePromotions(auth.profile)) return { ok: false, error: PROMO_MANAGER_ONLY };

  const parsed = promoSettingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the Promotions settings.' };

  const payload: Record<string, unknown> = {
    enabled: parsed.data.enabled,
    title: parsed.data.title,
    starts_at: parsed.data.starts_at ?? null,
    ends_at: parsed.data.ends_at ?? null,
    dealer_visible: parsed.data.dealer_visible,
    deduct_on: parsed.data.deduct_on,
  };
  if (parsed.data.show_dealer_promo_count !== undefined && auth.profile.role === 'super_admin') {
    payload.show_dealer_promo_count = parsed.data.show_dealer_promo_count;
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('admin_set_promo_settings', { p_settings: payload });
  if (error) return { ok: false, error: dbMessage(error, 'Unable to save Promotions settings. Please try again.') };

  revalidateAllPromoPaths();
  return { ok: true, data: normalizePromoSettings(data) };
}

/** Loads recent promotional stock ledger movements (Owner & manage_products managers only). */
export async function loadPromoActivityAction(productId?: string): Promise<ActionResult<PromoLedgerEntry[]>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  if (!canManagePromotions(auth.profile)) return { ok: false, error: PROMO_MANAGER_ONLY };
  if (productId && !uuid.safeParse(productId).success) return { ok: false, error: 'Product not found.' };
  try {
    const entries = await loadPromoLedger(80, productId);
    return { ok: true, data: entries };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Unable to load stock activity.' };
  }
}
