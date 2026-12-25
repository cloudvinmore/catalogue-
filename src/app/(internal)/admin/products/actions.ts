'use server';

import { removeMedia } from '@/lib/storage-urls';
import { revalidatePath, revalidateTag } from 'next/cache';
import { z } from 'zod';
import { MEDIA_ACCESS, canAccess, type PermissionSet } from '@/lib/auth/permissions';
import { authorizePermission } from '@/lib/auth/session';
import { PROMO_CATALOGUE_CACHE_TAG } from '@/lib/global-cache';
import { loadPromoLedger } from '@/lib/promo';
import { normalizePromoSettings, type PromoLedgerEntry, type PromoSettings } from '@/lib/promo-shared';
import { createClient } from '@/lib/supabase/server';
import { exportRows, countPlan, sheetProductsSchema, type BulkAccess, type PlanCounts, type PlanItem, type UpsertProduct } from '@/lib/bulk-products';
import { applyDrafts, applyRequests, applyUpserts, loadExportProducts, planAll, type Failure } from '@/lib/bulk-products-server';
import { assertPriceFree } from '@/lib/price-guard';
import { PRODUCT_IMAGES_BUCKET, getProductForMedia, getProductSubmission, signThumbPaths, type ProductSubmission } from '@/lib/products';
import {
  approveSubmissionSchema,
  approveUpdateSchema,
  changesToJson,
  newColourSchema,
  productMediaSchema,
  productPhotosSchema,
  productPricingSchema,
  productSchema,
  rejectSchema,
  sendBackSchema,
  specsToJson,
  toRpcProduct,
  updateRequestSchema,
} from '@/lib/validation/product';
import type { PublishStatus } from '@/lib/publish';
import { AVAILABILITY_OPTIONS, OUT_OF_STOCK, OUT_OF_STOCK_VARIANTS_KEY, isOutOfStock, outOfStockVariantIds, structuredFieldFor } from '@/lib/specs';
import type { ActionResult } from '@/lib/utils';
import { dbMessage } from '@/lib/db-messages';

/*
 * Product writes for the owner and catalogue editors (manage_products: needs dealer price, never warehouse / production).
 * Every write goes through the caller's session, so RLS (migration 009) and admin_upsert_products re-check the same flag.
 * Media-only people (manage_media: Graphics, Digital Marketing) prepare products, prices included, and ask for approval
 * (039): submit_product_for_approval and submit_product_update_request. Nothing of theirs goes live, and no live price or
 * detail changes, until a Manager or the owner approves; the database refuses it (triggers on the product tables). Their
 * direct writes stay photos, colours and the main colour.
 */


/** Pages and the Pending badge (it lives in the shell) all move with a product's status. */
const refresh = (id?: string) => {
  revalidatePath('/', 'layout');
  for (const path of ['/', '/catalogue', '/pending', '/admin/products']) revalidatePath(path);
  if (id) {
    revalidatePath(`/pending/products/${id}`);
    revalidatePath(`/admin/products/${id}`);
    revalidatePath(`/products/${id}`);
  }
};

const uuid = z.string().uuid();

async function existingImages(supabase: Awaited<ReturnType<typeof createClient>>, productIds: string[]) {
  if (productIds.length === 0) return [] as string[];
  const { data } = await supabase.from('product_variants').select('images').in('product_id', productIds);
  return (data ?? []).flatMap((r) => (r.images as string[]) ?? []);
}

/**
 * Save from the full product form. A new product without a photo (or sent on purpose) waits for Graphics, hidden. A product
 * still waiting is published only with a photo on it; a live product's status is never changed from here.
 */
export async function saveProduct(input: unknown): Promise<ActionResult<{ id: string; status: PublishStatus }>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;

  const parsed = productSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the highlighted fields.' };
  const product = parsed.data;

  const supabase = await createClient();
  let current: PublishStatus | null = null;
  let prevSpecs: Record<string, unknown> | null = null;
  if (product.id) {
    const { data: row } = await supabase.from('products').select('publish_status, specs').eq('id', product.id).maybeSingle();
    if (!row) return { ok: false, error: 'Product not found.' };
    current = row.publish_status as PublishStatus;
    prevSpecs = (row.specs as Record<string, unknown> | null) ?? null;
  }
  const hasPhoto = product.variants.some((v) => v.is_active && v.images.length);
  let status = product.publish_status;
  if (!current) status = status === 'PENDING_MEDIA' || !hasPhoto ? 'PENDING_MEDIA' : 'PUBLISHED';
  else if (current === 'PUBLISHED') status = undefined;
  else if (status === 'PUBLISHED' && !hasPhoto) return { ok: false, error: 'Add a photo before publishing, or leave it with Graphics.' };
  // Publishing a waiting product turns it on: its stored switch is off only because it was waiting.
  const is_active = current && current !== 'PUBLISHED' && status === 'PUBLISHED' ? true : product.is_active;

  // Preserve per-colour out-of-stock variant IDs across full ProductForm saves, dropping deleted or deactivated variants.
  // If availability was moved off "Out of stock" directly in the form, clear the stale list so all colours become orderable.
  const activeIds = new Set(product.variants.filter((v) => v.is_active && v.id).map((v) => v.id!.toLowerCase()));
  const clearedFromOos = isOutOfStock(prevSpecs?.availability) && !isOutOfStock(product.specs.availability);
  const keptOos = clearedFromOos ? [] : outOfStockVariantIds(prevSpecs).filter((vid) => activeIds.has(vid));
  const rpcProduct = toRpcProduct({ ...product, is_active, publish_status: status });
  const finalSpecs: Record<string, unknown> = keptOos.length
    ? { ...rpcProduct.specs, [OUT_OF_STOCK_VARIANTS_KEY]: keptOos }
    : rpcProduct.specs;

  const before = product.id ? await existingImages(supabase, [product.id]) : [];
  const { data, error } = await supabase.rpc('admin_upsert_products', {
    p_products: [{ ...rpcProduct, specs: finalSpecs }],
    p_prune_variants: true,
  });
  if (error) return { ok: false, error: dbMessage(error) };

  const id = (data as { ids: string[] }).ids[0];

  // Delete photos that are no longer referenced by this product.
  const kept = new Set(product.variants.flatMap((v) => v.images));
  const orphans = before.filter((p) => !kept.has(p));
  if (orphans.length) await removeMedia(supabase, PRODUCT_IMAGES_BUCKET, orphans);

  refresh(id);
  return { ok: true, data: { id, status: status ?? current ?? 'PUBLISHED' } };
}

const availabilitySchema = z.object({ id: z.string().uuid(), availability: z.enum(AVAILABILITY_OPTIONS) });
const IN_STOCK_AVAILABILITIES = AVAILABILITY_OPTIONS.filter((o) => !isOutOfStock(o));
const stockStateSchema = z.object({
  id: z.string().uuid(),
  availability: z.enum(AVAILABILITY_OPTIONS).optional(),
  outOfStockVariantIds: z.array(z.string().uuid()).max(200),
});

/** Strip any stored availability (incl. legacy/custom clashes) and internal `out_of_stock_variants` key before writing back. */
function baseSpecsWithoutStock(specs: Record<string, unknown> | null | undefined): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(specs ?? {}).filter(([key]) => key !== OUT_OF_STOCK_VARIANTS_KEY && structuredFieldFor(key)?.key !== 'availability'),
  );
}

/** Previous stored in-stock choice (if it matches one of the allowed options), else `'Ready stock'`. */
function previousInStockChoice(specs: Record<string, unknown> | null | undefined): (typeof AVAILABILITY_OPTIONS)[number] {
  const raw = typeof specs?.availability === 'string' ? specs.availability.trim().toLowerCase() : '';
  return IN_STOCK_AVAILABILITIES.find((o) => o.toLowerCase() === raw) ?? 'Ready stock';
}

/** The "Out of stock" switch for single-colour or whole-product updates: updates `specs.availability` and clears per-colour overrides. */
export async function setProductAvailability(input: unknown): Promise<ActionResult> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const parsed = availabilitySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Choose an availability.' };
  const { id, availability } = parsed.data;

  const supabase = await createClient();
  const { data: row, error: readError } = await supabase.from('products').select('specs').eq('id', id).maybeSingle();
  if (readError || !row) return { ok: false, error: 'Product not found.' };
  const kept = baseSpecsWithoutStock((row.specs ?? {}) as Record<string, unknown>);
  const { data: saved, error } = await supabase
    .from('products')
    .update({ specs: { ...kept, availability } })
    .eq('id', id)
    .select('id')
    .maybeSingle();
  if (error || !saved) return { ok: false, error: 'Unable to save the availability. Please try again.' };

  refresh(id);
  return { ok: true };
}

/**
 * Per-colour stock manager (zero SQL: stored in `products.specs.out_of_stock_variants`).
 * - All active variants OOS → sets `specs.availability = 'Out of stock'` and stores all active IDs.
 * - Some active variants OOS → stores those IDs and restores `specs.availability` to an in-stock value if it was `'Out of stock'`.
 * - Zero active variants OOS (and restoring in stock) → deletes `specs.out_of_stock_variants` and sets the chosen in-stock value.
 */
export async function setProductStockState(
  input: unknown,
): Promise<ActionResult<{ availability: (typeof AVAILABILITY_OPTIONS)[number]; outOfStockVariantIds: string[] }>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const parsed = stockStateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Check the selected colours and availability.' };
  const { id, availability } = parsed.data;

  const supabase = await createClient();
  const [{ data: row, error: readError }, { data: variants, error: variantsError }] = await Promise.all([
    supabase.from('products').select('specs').eq('id', id).maybeSingle(),
    supabase.from('product_variants').select('id').eq('product_id', id).eq('is_active', true),
  ]);
  if (readError || !row) return { ok: false, error: 'Product not found.' };
  if (variantsError) return { ok: false, error: 'Unable to verify the product colours. Please try again.' };

  const activeIds = ((variants ?? []) as { id: string }[]).map((v) => v.id.toLowerCase());
  const activeSet = new Set(activeIds);
  const requestedOos = [...new Set(parsed.data.outOfStockVariantIds.map((vid) => vid.toLowerCase()))];
  if (requestedOos.some((vid) => !activeSet.has(vid))) {
    return { ok: false, error: 'One or more selected colours are not active on this product. Reload and try again.' };
  }

  const prevSpecs = (row.specs ?? {}) as Record<string, unknown>;
  const kept = baseSpecsWithoutStock(prevSpecs);
  const prevInStock = previousInStockChoice(prevSpecs);
  const passedInStock = availability && !isOutOfStock(availability) ? availability : null;

  const allActiveOut = activeIds.length > 0 && requestedOos.length === activeIds.length;
  const requestedWholeOut = isOutOfStock(availability) && requestedOos.length === 0;

  let nextAvailability: (typeof AVAILABILITY_OPTIONS)[number];
  let nextOosIds: string[];
  if (allActiveOut || requestedWholeOut) {
    nextAvailability = OUT_OF_STOCK;
    nextOosIds = activeIds;
  } else if (requestedOos.length > 0) {
    nextAvailability = passedInStock ?? (isOutOfStock(prevSpecs.availability) ? 'Ready stock' : prevInStock);
    nextOosIds = requestedOos;
  } else {
    nextAvailability = passedInStock ?? prevInStock;
    nextOosIds = [];
  }

  const nextSpecs: Record<string, unknown> = nextOosIds.length
    ? { ...kept, availability: nextAvailability, [OUT_OF_STOCK_VARIANTS_KEY]: nextOosIds }
    : { ...kept, availability: nextAvailability };

  const { data: saved, error } = await supabase
    .from('products')
    .update({ specs: nextSpecs })
    .eq('id', id)
    .select('id')
    .maybeSingle();
  if (error || !saved) return { ok: false, error: 'Unable to save the stock status. Please try again.' };

  refresh(id);
  return { ok: true, data: { availability: nextAvailability, outOfStockVariantIds: nextOosIds } };
}

type Client = Awaited<ReturnType<typeof createClient>>;

/*
 * Hide, restore and delete: one function each, used by the single actions and by bulkProductLifecycle. They write with the
 * caller's session and revalidate nothing; whoever calls them does that once.
 */
type Outcome = { ok: true; availability?: string } | { ok: false; error: string };

async function deleteOne(supabase: Client, id: string): Promise<Outcome> {
  const images = await existingImages(supabase, [id]);
  // Its video and guide (057); the row goes with the product, so read the paths first. An error = nothing to clean.
  const extras = (await supabase.rpc('get_product_extras', { p_product_id: id })).data as { video_path?: string | null; manual_path?: string | null } | null;
  const files = [extras?.video_path, extras?.manual_path].filter((p): p is string => Boolean(p));
  const { data: gone, error } = await supabase.from('products').delete().eq('id', id).select('id');
  if (error) {
    // A foreign key still holding the product: never a raw Postgres message, and Hide keeps everything.
    if (error.code === '23503') return { ok: false, error: 'This product is still referenced by other records, so it cannot be deleted. Hide it instead.' };
    return { ok: false, error: 'Unable to delete the product. Please try again, or hide it instead.' };
  }
  // RLS answers a refused delete with zero rows, not an error.
  if (!gone?.length) return { ok: false, error: 'Unable to delete the product. It may already be removed, or you may not have permission.' };
  if (images.length) await removeMedia(supabase, PRODUCT_IMAGES_BUCKET, images);
  if (files.length) await removeMedia(supabase, 'product-files', files);
  return { ok: true };
}

/**
 * Hide a live product (zero SQL: `products.is_active = false` on a PUBLISHED row, the same switch the product form's
 * "Show this product" box writes). Every catalogue view (staff, dealer, search, kiosk, lookbooks) already requires `is_active`.
 * Photos, colours, specs, prices and per-colour stock stay exactly as they were, so it can come back months later.
 */
async function hideOne(supabase: Client, id: string): Promise<Outcome> {
  const { data, error } = await supabase.from('products').update({ is_active: false }).eq('id', id).eq('publish_status', 'PUBLISHED').select('id').maybeSingle();
  if (error || !data) return { ok: false, error: 'Unable to hide the product. Only a published product can be hidden.' };
  return { ok: true };
}

/**
 * Restore a hidden product straight to In stock: switches it back on and clears every out-of-stock mark (the whole-product
 * availability returns to its last in-stock choice, else Ready stock; per-colour marks are removed), so it reappears ready to sell.
 */
async function restoreOne(supabase: Client, id: string): Promise<Outcome> {
  const { data: row } = await supabase.from('products').select('specs, publish_status').eq('id', id).maybeSingle();
  if (!row || row.publish_status !== 'PUBLISHED') return { ok: false, error: 'Only a hidden published product can be restored.' };

  const specs = (row.specs ?? {}) as Record<string, unknown>;
  const availability = previousInStockChoice(specs);
  const { data, error } = await supabase
    .from('products')
    .update({ is_active: true, specs: { ...baseSpecsWithoutStock(specs), availability } })
    .eq('id', id)
    .select('id')
    .maybeSingle();
  if (error || !data) return { ok: false, error: 'Unable to restore the product. Please try again.' };
  return { ok: true, availability };
}

const NOT_FOUND = 'This product could not be found. Refresh the page and try again.';

export async function deleteProduct(id: string): Promise<ActionResult> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: NOT_FOUND };

  const done = await deleteOne(await createClient(), id);
  if (!done.ok) return done;

  refresh(id);
  revalidateCatalogues();
  return { ok: true };
}

/** Catalogues, dealer catalogue, search and lists all read the product views: move them together. */
function revalidateCatalogues() {
  for (const path of ['/catalogue', '/dealer', '/dealer/catalogue', '/kiosk', '/admin/products']) revalidatePath(path);
}

const hideSchema = z.object({ id: z.string().uuid() });

export async function hideProduct(input: unknown): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const parsed = hideSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: NOT_FOUND };

  const done = await hideOne(await createClient(), parsed.data.id);
  if (!done.ok) return done;

  refresh(parsed.data.id);
  revalidateCatalogues();
  return { ok: true, data: { id: parsed.data.id } };
}

export async function restoreProductToInStock(input: unknown): Promise<ActionResult<{ id: string; availability: string }>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const parsed = hideSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: NOT_FOUND };

  const done = await restoreOne(await createClient(), parsed.data.id);
  if (!done.ok) return done;

  refresh(parsed.data.id);
  revalidateCatalogues();
  return { ok: true, data: { id: parsed.data.id, availability: done.availability ?? 'Ready stock' } };
}

const bulkLifecycleSchema = z.strictObject({
  action: z.enum(['hide', 'restore', 'delete']),
  ids: z.array(uuid).min(1, 'Select at least one product').max(100, 'Select at most 100 products at a time'),
});

export type BulkLifecycleResult = { done: { id: string; availability?: string }[]; failed: { id: string; reason: string }[] };

/**
 * Hide, restore or delete the products selected in the list. Each goes through the same function as the single action, on the
 * caller's own session, four at a time. One that fails keeps its reason and the rest still happen.
 */
export async function bulkProductLifecycle(input: unknown): Promise<ActionResult<BulkLifecycleResult>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const parsed = bulkLifecycleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the selection.' };

  const ids = [...new Set(parsed.data.ids)];
  const run = { hide: hideOne, restore: restoreOne, delete: deleteOne }[parsed.data.action];
  const supabase = await createClient();
  const done: BulkLifecycleResult['done'] = [];
  const failed: BulkLifecycleResult['failed'] = [];

  const one = async (id: string) => {
    try {
      const res = await run(supabase, id);
      if (res.ok) done.push({ id, availability: res.availability });
      else failed.push({ id, reason: res.error });
    } catch (e) {
      console.error('[bulk-lifecycle]', e);
      failed.push({ id, reason: 'Unable to change this product. Please try again.' });
    }
  };
  for (let i = 0; i < ids.length; i += 4) await Promise.all(ids.slice(i, i + 4).map(one));

  if (done.length) {
    refresh();
    revalidateCatalogues();
  }
  return { ok: true, data: { done, failed } };
}

type MediaColours = z.output<typeof productMediaSchema>['variants'];

/** Colour names, photos and main colour, colour by colour, then the storage files nothing uses any more. */
async function saveColours(supabase: Client, variants: MediaColours): Promise<ActionResult> {
  const orphans: string[] = [];
  for (const v of variants) {
    if (v.color_name !== undefined) {
      const named = await supabase.rpc('update_variant_details', { p_variant_id: v.id, p_color_name: v.color_name, p_color_hex: v.color_hex ?? '' });
      if (named.error) return { ok: false, error: dbMessage(named.error, 'Unable to save the colour name. Please try again.') };
    }
    const res = await supabase.rpc('update_variant_media', { p_variant_id: v.id, p_images: v.images, p_is_hero: v.is_hero });
    if (res.error) return { ok: false, error: dbMessage(res.error, 'Unable to save the photos. Please try again.') };
    orphans.push(...((res.data as string[] | null) ?? []));
  }
  if (orphans.length) await removeMedia(supabase, PRODUCT_IMAGES_BUCKET, orphans);
  return { ok: true };
}

/**
 * Name, brand, categories, tags, description, specifications, colour names, photos and main colour. Prices, SKUs and status
 * cannot be sent. For a live product the database takes these details from a Manager or the owner only (039): everyone
 * else saves its photos with saveProductPhotos and asks for the rest.
 */
export async function saveProductMedia(input: unknown): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const parsed = productMediaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the highlighted fields.' };
  const { id, name, brand, categories, tags, description, specs, variants } = parsed.data;

  const supabase = await createClient();
  const existing = await getProductForMedia(id).catch(() => null);
  const activeIds = new Set((existing?.variants ?? []).filter((v) => v.is_active !== false).map((v) => v.id.toLowerCase()));
  const clearedFromOos = isOutOfStock(existing?.specs?.availability) && !isOutOfStock(specs.availability);
  const keptOos = clearedFromOos ? [] : outOfStockVariantIds(existing?.specs).filter((vid) => activeIds.has(vid));
  const flatSpecs = specsToJson(specs);
  const mergedSpecs: Record<string, unknown> = keptOos.length ? { ...flatSpecs, [OUT_OF_STOCK_VARIANTS_KEY]: keptOos } : flatSpecs;
  const details = { name, brand, categories, description, specs: mergedSpecs, ...(tags ? { tags } : {}) };
  const { error } = await supabase.rpc('update_product_details', { p_product_id: id, p_details: details });
  if (error) return { ok: false, error: dbMessage(error, 'Unable to save the details. Please try again.') };
  const colours = await saveColours(supabase, variants);
  if (!colours.ok) return colours;

  refresh(id);
  return { ok: true };
}

/** Photos, colour names and main colour only: what anyone with media rights may change on a live product. */
export async function saveProductPhotos(input: unknown): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const parsed = productPhotosSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the colours.' };

  const supabase = await createClient();
  const colours = await saveColours(supabase, parsed.data.variants);
  if (!colours.ok) return colours;
  refresh(parsed.data.id);
  return { ok: true };
}

/** A new colour on an existing product. No price is read or sent: it starts at the product's own price. */
export async function addProductColour(input: unknown): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const parsed = newColourSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the colour.' };
  const { product_id, variant_sku, color_name, color_hex } = parsed.data;

  const supabase = await createClient();
  const { error } = await supabase.rpc('add_product_colour', { p_product_id: product_id, p_variant_sku: variant_sku, p_color_name: color_name, p_color_hex: color_hex });
  if (error) return { ok: false, error: dbMessage(error, 'Unable to add the colour. Please try again.') };
  refresh(product_id);
  return { ok: true };
}

/**
 * A new product, or one not live yet, with everything on it (prices included): it is saved hidden, waiting for a Manager
 * or the owner (039). Nothing sent here can publish; the database sets the status itself.
 */
export async function submitProductForApproval(input: unknown): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const parsed = productSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the highlighted fields.' };
  if (!parsed.data.variants.some((v) => v.is_active && v.images.length)) return { ok: false, error: 'Add at least one photo before sending.' };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('submit_product_for_approval', { p_product: toRpcProduct(parsed.data) });
  if (error) return { ok: false, error: dbMessage(error) };
  const { id, orphans } = data as { id: string; orphans: string[] };
  if (orphans.length) await removeMedia(supabase, PRODUCT_IMAGES_BUCKET, orphans);
  refresh(id);
  return { ok: true, data: { id } };
}

/** The live product as it stands, prices included, asked for only when somebody opens the change-request form. */
export async function loadProductForRequest(id: string): Promise<ActionResult<{ product: ProductSubmission }>> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success) return { ok: false, error: 'This product could not be found. Refresh the page and try again.' };
  const product = await getProductSubmission(id).catch(() => null);
  if (!product || product.publish_status !== 'PUBLISHED') return { ok: false, error: 'This product cannot take a change request.' };
  return { ok: true, data: { product } };
}

/** Ask for new prices or details on a live product. The live product is not touched. */
export async function requestProductUpdate(input: unknown): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const parsed = updateRequestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the highlighted fields.' };
  const { product_id, changes, note } = parsed.data;

  const supabase = await createClient();
  const { error } = await supabase.rpc('submit_product_update_request', { p_product_id: product_id, p_changes: changesToJson(changes), p_note: note || null });
  if (error) return { ok: false, error: dbMessage(error, 'Unable to send the request. Please try again.') };
  refresh(product_id);
  return { ok: true };
}

/* Decisions: a Manager (manage_products) or the owner. The database checks the same right again. */

export async function approveSubmission(input: unknown): Promise<ActionResult> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const parsed = approveSubmissionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the prices.' };
  const { id, seen, edits } = parsed.data;

  const supabase = await createClient();
  const { error } = await supabase.rpc('approve_product_submission', { p_product_id: id, p_seen: seen, p_edits: edits ? changesToJson(edits) : null });
  if (error) return { ok: false, error: dbMessage(error) };
  refresh(id);
  return { ok: true };
}

export async function requestSubmissionChanges(input: unknown): Promise<ActionResult> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const parsed = sendBackSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Say what needs changing.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('request_product_changes', { p_product_id: parsed.data.id, p_review_note: parsed.data.note });
  if (error) return { ok: false, error: dbMessage(error, 'Unable to request changes. Please try again.') };
  refresh(parsed.data.id);
  return { ok: true };
}

export async function rejectSubmission(input: unknown): Promise<ActionResult> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const parsed = rejectSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the note.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('reject_product_submission', { p_product_id: parsed.data.id, p_review_note: parsed.data.note || null });
  if (error) return { ok: false, error: dbMessage(error, 'Unable to reject the product. Please try again.') };
  refresh(parsed.data.id);
  return { ok: true };
}

export async function approveUpdateRequest(input: unknown): Promise<ActionResult> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const parsed = approveUpdateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the prices.' };
  const { id, overrides } = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc('approve_product_update_request', { p_request_id: id, p_overrides: overrides ? changesToJson(overrides) : null });
  if (error) return { ok: false, error: dbMessage(error) };
  refresh();
  return { ok: true };
}

export async function rejectUpdateRequest(input: unknown): Promise<ActionResult> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const parsed = rejectSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the note.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('reject_product_update_request', { p_request_id: parsed.data.id, p_review_note: parsed.data.note || null });
  if (error) return { ok: false, error: dbMessage(error, 'Unable to reject the request. Please try again.') };
  refresh();
  return { ok: true };
}

/**
 * Photos are on a product a manager already priced: from a Manager or the owner it goes live, from anyone else it now waits
 * for one of them (the database decides, after checking the photo and the prices).
 */
export async function confirmProductMedia(id: string): Promise<ActionResult<{ status: PublishStatus | null }>> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  if (!uuid.safeParse(id).success) return { ok: false, error: 'This product could not be found. Refresh the page and try again.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('confirm_product_media', { p_product_id: id });
  if (error) return { ok: false, error: dbMessage(error, 'Unable to publish the product. Please try again.') };
  // Where it went (051): a draft with no price waits for a Manager to price it, a priced one waits for approval. Read through
  // the price-free function, so the answer carries a status and never a price.
  const after = await getProductForMedia(id).catch(() => null);
  refresh(id);
  return { ok: true, data: { status: (after?.publish_status as PublishStatus | undefined) ?? null } };
}

const HANDLED = 'Someone else has already handled this product. Reload the page.';

/**
 * Verify & Publish: a manager prices a waiting product and it goes live. One without a photo (an older unpriced row, or a
 * photo removed since) keeps the prices and goes to Graphics instead, hidden until they add one.
 */
export async function priceAndPublishProduct(input: unknown): Promise<ActionResult<{ status: PublishStatus }>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const parsed = productPricingSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the prices.' };
  const { id, ...prices } = parsed.data;

  const supabase = await createClient();
  const { data: colours, error: colourError } = await supabase.from('product_variants').select('images, price_delta, color_name').eq('product_id', id).eq('is_active', true);
  if (colourError) return { ok: false, error: dbMessage(colourError) };
  // A colour price change must not take any price to zero or below (QA P1-13; Postgres repeats it at publish, 054).
  const floor = Math.min(prices.mrp_price, prices.dp_price);
  const below = (colours ?? []).find((v) => floor + Number(v.price_delta ?? 0) <= 0);
  if (below) return { ok: false, error: `${below.color_name as string}: its colour price change brings the price to zero or below. Fix it in the product editor first.` };
  const status: PublishStatus = colours?.some((v) => (v.images as string[]).length) ? 'PUBLISHED' : 'PENDING_MEDIA';

  const { data, error } = await supabase
    .from('products')
    .update({ ...prices, publish_status: status, is_active: status === 'PUBLISHED', review_note: null })
    .eq('id', id)
    .eq('publish_status', 'PENDING_PRICING')
    .select('id');
  if (error) return { ok: false, error: dbMessage(error) };
  if (!data?.length) return { ok: false, error: HANDLED };
  refresh(id);
  return { ok: true, data: { status } };
}

/** Back to Graphics with a note saying what to change. */
export async function sendBackProduct(input: unknown): Promise<ActionResult> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const parsed = sendBackSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Say what needs changing.' };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from('products')
    .update({ publish_status: 'CHANGES_REQUESTED', review_note: parsed.data.note, is_active: false })
    .eq('id', parsed.data.id)
    .eq('publish_status', 'PENDING_PRICING')
    .select('id');
  if (error) return { ok: false, error: dbMessage(error) };
  if (!data?.length) return { ok: false, error: HANDLED };
  refresh(parsed.data.id);
  return { ok: true };
}

/** Remove photos uploaded during an unsaved edit (called when the form is abandoned). */
export async function discardUploads(paths: string[]): Promise<ActionResult> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const safe = z.array(z.string().regex(/^products\/[A-Z0-9._-]+\/[A-Z0-9._-]+\/[0-9a-f-]{36}\.webp$/)).max(50).safeParse(paths);
  if (!safe.success || safe.data.length === 0) return { ok: true };

  const supabase = await createClient();
  // Never delete a path that a saved variant still references (hidden colours included, which media editors cannot read).
  const { data, error } = await supabase.rpc('unreferenced_product_images', { p_paths: safe.data });
  if (error) return { ok: false, error: dbMessage(error) };
  const removable = (data as string[] | null) ?? [];
  if (removable.length) await removeMedia(supabase, PRODUCT_IMAGES_BUCKET, removable);
  return { ok: true };
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Bulk sheet: download, preview, submit for approval, bulk update (migration 051)                                        */
/* ------------------------------------------------------------------------------------------------------------------ */

/*
 * One sheet, two kinds of person. `full` (manage_products: a Manager or the owner) reads and writes prices and saves through
 * admin_upsert_products. `media` (Digital Marketing, Graphics) reads through the price-free views only, never sees a live price,
 * and writes only what the approval gate (039) allows: new products as hidden drafts (bulk_submit_product_drafts) and changes to
 * live products as change requests (submit_product_update_request). The access is decided here from the session's flags, never
 * from anything the browser sends, and the browser sends structured rows that are planned again here against the live rows.
 */

const accessOf = (profile: { permissions: PermissionSet }): BulkAccess => (canAccess(profile, 'manage_products') ? 'full' : 'media');

const SHEET_PROBLEM = 'The sheet rows are not valid. Choose the file again.';

export type BulkExport = { access: BulkAccess; rows: Record<string, string | number>[] };

/** The catalogue as a sheet the person can edit and upload again. A `media` sheet has no price column filled or even named in its rows. */
export async function exportProductsForBulkEdit(): Promise<ActionResult<BulkExport>> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const access = accessOf(auth.profile);
  try {
    const rows = exportRows(await loadExportProducts(access), access);
    return { ok: true, data: { access, rows: access === 'media' ? assertPriceFree(rows, 'bulk export') : rows } };
  } catch (e) {
    return { ok: false, error: e instanceof Error && !/price/i.test(e.message) ? e.message : 'Unable to export the products. Please try again.' };
  }
}

export type BulkPreview = { access: BulkAccess; items: PlanItem[]; counts: PlanCounts };

/** What each product of the sheet would do, judged against the live rows. Writes nothing. */
export async function previewBulkProductSheet(input: unknown): Promise<ActionResult<BulkPreview>> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  const parsed = sheetProductsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: SHEET_PROBLEM };
  const access = accessOf(auth.profile);
  try {
    const items = (await planAll(access, parsed.data)).map((o) => o.item);
    return { ok: true, data: { access, items: access === 'media' ? assertPriceFree(items, 'bulk preview') : items, counts: countPlan(items) } };
  } catch (e) {
    return { ok: false, error: e instanceof Error && !/price/i.test(e.message) ? e.message : 'Unable to check the sheet. Please try again.' };
  }
}

export type BulkApplyResult = { created: number; updated: number; requested: number; unchanged: number; failed: Failure[] };

/** A Manager or the owner: new SKUs become hidden products waiting for photos (never live without one); the rest merge field by field. */
export async function bulkUpdateProducts(input: unknown): Promise<ActionResult<BulkApplyResult>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const parsed = sheetProductsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: SHEET_PROBLEM };

  try {
    const outcomes = await planAll('full', parsed.data);
    const failed: Failure[] = [];
    const upserts: UpsertProduct[] = [];
    const kindOf = new Map<string, string>();
    let unchanged = 0;
    for (const o of outcomes) {
      if (o.item.kind === 'error') failed.push({ sku: o.item.sku, reason: o.item.error ?? 'Unable to save this product.' });
      else if (!o.write || o.item.kind === 'unchanged') unchanged += 1;
      else if (o.write.kind === 'upsert') {
        upserts.push(o.write.product);
        kindOf.set(o.item.sku, o.item.kind);
      }
    }
    const done = await applyUpserts(upserts);
    failed.push(...done.failed);
    if (done.saved.length) refresh();
    return {
      ok: true,
      data: {
        created: done.saved.filter((s) => kindOf.get(s) === 'new').length,
        updated: done.saved.filter((s) => kindOf.get(s) === 'update').length,
        requested: 0,
        unchanged,
        failed,
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Unable to save the sheet. Please try again.' };
  }
}

/** Digital Marketing and Graphics: nothing here goes live. New products are hidden drafts, changes to live ones are requests. */
export async function bulkSubmitForApproval(input: unknown, note: unknown): Promise<ActionResult<BulkApplyResult>> {
  const auth = await authorizePermission(MEDIA_ACCESS);
  if (!auth.ok) return auth;
  if (accessOf(auth.profile) === 'full') return { ok: false, error: 'Managers and the owner use Bulk import & update.' };
  const parsed = sheetProductsSchema.safeParse(input);
  const text = z.string().trim().max(500, 'At most 500 characters').default('').safeParse(note ?? '');
  if (!parsed.success || !text.success) return { ok: false, error: text.success ? SHEET_PROBLEM : text.error.issues[0]?.message ?? SHEET_PROBLEM };

  try {
    const outcomes = await planAll('media', parsed.data);
    const failed: Failure[] = [];
    const drafts: Extract<(typeof outcomes)[number]['write'], { kind: 'draft' }>['product'][] = [];
    const requests: { sku: string; productId: string; changes: object }[] = [];
    let unchanged = 0;
    for (const o of outcomes) {
      if (o.item.kind === 'error') failed.push({ sku: o.item.sku, reason: o.item.error ?? 'Unable to send this product.' });
      else if (!o.write || o.item.kind === 'unchanged') unchanged += 1;
      else if (o.write.kind === 'draft') drafts.push(o.write.product);
      else if (o.write.kind === 'request') requests.push({ sku: o.item.sku, productId: o.write.productId, changes: o.write.changes });
    }
    const [made, asked] = [await applyDrafts(drafts), await applyRequests(requests, text.data)];
    failed.push(...made.failed, ...asked.failed);
    if (made.saved.length || asked.saved.length) refresh();
    return { ok: true, data: { created: made.saved.length, updated: 0, requested: asked.saved.length, unchanged, failed } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Unable to send the sheet. Please try again.' };
  }
}

/* ---- approve many at once (Pending, Product Approvals) ---- */

const bulkApprovalSchema = z
  .array(
    z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('product'), id: uuid, seen: z.string().min(1).max(40), sku: z.string().max(60), name: z.string().max(200) }),
      z.strictObject({ kind: z.literal('update'), id: uuid, sku: z.string().max(60), name: z.string().max(200) }),
    ]),
  )
  .min(1, 'Select at least one item')
  .max(100, 'Approve at most 100 items at a time');

export type BulkApproval = { approved: number; failed: { key: string; sku: string; name: string; reason: string }[] };

/**
 * A Manager or the owner approves the ticked items. Each goes through the same function as a single approval, on the caller's own
 * session: a new product only while it is still the version the reviewer saw (`seen`), a change request as it was filed. One that
 * cannot be approved stays in the queue with its reason; the rest are published.
 */
export async function bulkApproveProducts(input: unknown): Promise<ActionResult<BulkApproval>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const parsed = bulkApprovalSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the selection.' };

  const items = [...new Map(parsed.data.map((i) => [i.id, i])).values()];
  const supabase = await createClient();
  const failed: BulkApproval['failed'] = [];
  let approved = 0;

  const approve = async (item: (typeof items)[number]) => {
    const { error } =
      item.kind === 'product'
        ? await supabase.rpc('approve_product_submission', { p_product_id: item.id, p_seen: item.seen, p_edits: null })
        : await supabase.rpc('approve_product_update_request', { p_request_id: item.id, p_overrides: null });
    if (!error) return void (approved += 1);
    failed.push({ key: item.id, sku: item.sku, name: item.name, reason: dbMessage(error, 'Unable to approve. Open it to review.') });
  };
  // A few at a time: each approval is its own transaction, and the database serialises them anyway.
  for (let i = 0; i < items.length; i += 4) await Promise.all(items.slice(i, i + 4).map(approve));

  if (approved) refresh();
  return { ok: true, data: { approved, failed } };
}

/** Signs active colour thumbnails lazily when `StockOverlay` opens on `/admin/products` (never trusts client paths). */
export async function loadVariantThumbs(productId: string): Promise<ActionResult<Record<string, string>>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  if (!uuid.safeParse(productId).success) return { ok: false, error: NOT_FOUND };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('product_variants')
    .select('id, images')
    .eq('product_id', productId)
    .eq('is_active', true);
  if (error) return { ok: false, error: 'Unable to load colour thumbnails.' };
  const firstPaths = ((data ?? []) as { id: string; images: string[] | null }[])
    .flatMap((v) => (v.images?.[0] ? [[v.id, v.images[0]] as const] : []));
  const urls = await signThumbPaths(firstPaths.map(([, p]) => p));
  const out: Record<string, string> = {};
  for (const [id, path] of firstPaths) if (urls[path]) out[id] = urls[path];
  return { ok: true, data: out };
}

/* ---- Promotions catalogue & atomic live stock management (Owner & manage_products ONLY) ---- */

const promoProductSchema = z.object({
  productId: uuid,
  isPromo: z.boolean(),
  displayFloor: z.boolean().optional(),
  variantStocks: z.record(uuid, z.number().int().min(0).max(99999)).optional(),
  note: z.string().trim().max(300).optional(),
});

export type PromoProductSaveResult = {
  productId: string;
  isPromo: boolean;
  displayFloor: boolean;
  totalStock: number;
  variantStocks: Record<string, number>;
};

/**
 * Atomically toggles `products.is_promo` and sets per-colour `promo_stock` counts (writing ledger rows inside Postgres).
 * Strictly limited to Owner and `manage_products` managers (never media-only or price-free roles).
 */
export async function setProductPromoState(input: unknown): Promise<ActionResult<PromoProductSaveResult>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  const parsed = promoProductSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the promotional stock values.' };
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

  refresh(productId);
  revalidateCatalogues();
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

const promoSettingsSchema = z.object({
  enabled: z.boolean(),
  title: z.string().trim().min(1, 'Enter a section title.').max(40, 'Keep the title under 40 characters.'),
  starts_at: z.string().nullable().optional(),
  ends_at: z.string().nullable().optional(),
  dealer_visible: z.boolean(),
  show_dealer_promo_count: z.boolean().optional(),
  deduct_on: z.enum(['draft', 'issued']),
});

/** Saves `app_settings.promo_catalogue` (Owner & manage_products; `show_dealer_promo_count` enforced Owner-only in SQL). */
export async function savePromoSettingsAction(input: unknown): Promise<ActionResult<PromoSettings>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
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

  revalidateTag(PROMO_CATALOGUE_CACHE_TAG);
  revalidatePath('/admin/products');
  revalidatePath('/');
  revalidatePath('/catalogue');
  revalidatePath('/dealer');
  revalidatePath('/dealer/catalogue');
  revalidateCatalogues();
  return { ok: true, data: normalizePromoSettings(data) };
}

/** Loads recent promotional stock ledger movements (Owner & manage_products only). */
export async function loadPromoLedgerAction(productId?: string): Promise<ActionResult<PromoLedgerEntry[]>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return auth;
  if (productId && !uuid.safeParse(productId).success) return { ok: false, error: NOT_FOUND };
  try {
    const entries = await loadPromoLedger(50, productId);
    return { ok: true, data: entries };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Unable to load stock activity.' };
  }
}
