import 'server-only';
import { signDealerFiles, signDealerImages } from '@/lib/dealer/media';
import { assertPriceFree } from '@/lib/price-guard';
import type { EditExtras, LibraryShade, ModelPlacement, MtoShade, ProductExtras, ProductModel, StoredFile } from '@/lib/product-extras-shared';
import { PRODUCT_IMAGES_BUCKET } from '@/lib/products';
import { signMediaPaths } from '@/lib/storage-urls';
import { createClient } from '@/lib/supabase/server';

/*
 * Reads for migrations 057 and 064. Code may reach production before the SQL does, so a missing view or function means "no extras",
 * never an error page. Staff links are signed with the person's own session; dealer links by the service role, only for
 * paths the `dealer_product_extras` / `dealer_product_models` views returned to this request.
 */

const MISSING = new Set(['PGRST202', 'PGRST205', '42P01', '42883']);
const report = (where: string, error: { code?: string; message: string }) => {
  if (!MISSING.has(error.code ?? '')) console.error(`[product extras] ${where}: ${error.message}`);
};

type ShadeRow = { id: string; name: string; hex: string | null; swatch_path: string | null };
type ViewRow = { moq_qty: number | null; pack_qty: number | null; video_path: string | null; manual_path: string | null; shades: ShadeRow[] | null };
type ModelRow = { model_glb_path: string; model_usdz_path: string | null; model_ar_placement: ModelPlacement };
type Signer = (paths: string[]) => Promise<Record<string, string>>;

const COLS = 'moq_qty, pack_qty, video_path, manual_path, shades';

/** A file that cannot be signed leaves the rest of the page standing. */
async function safely(sign: Signer, paths: (string | null)[]): Promise<Record<string, string>> {
  const wanted = paths.filter((p): p is string => Boolean(p));
  if (!wanted.length) return {};
  try {
    return await sign(wanted);
  } catch (e) {
    console.error('[product extras] signing failed', e);
    return {};
  }
}

const VIEWS = {
  staff: { extras: 'product_extras_public', models: 'product_models_public' },
  dealer: { extras: 'dealer_product_extras', models: 'dealer_product_models' },
} as const;

async function fromView(door: keyof typeof VIEWS, productId: string, files: Signer, images: Signer): Promise<ProductExtras | null> {
  const supabase = await createClient();
  const view = VIEWS[door];
  // Two reads side by side: the 064 view is separate, so a database without it still shows everything of 057.
  const [{ data, error }, found] = await Promise.all([
    supabase.from(view.extras).select(COLS).eq('product_id', productId).maybeSingle(),
    supabase.from(view.models).select('model_glb_path, model_usdz_path, model_ar_placement').eq('product_id', productId).maybeSingle(),
  ]);
  if (error) report(view.extras, error);
  if (found.error) report(view.models, found.error);
  if (!data) return null;
  const row = data as unknown as ViewRow;
  const modelRow = found.data as unknown as ModelRow | null;
  const shades = row.shades ?? [];
  const [fileUrls, photoUrls] = await Promise.all([
    safely(files, [row.video_path, row.manual_path, modelRow?.model_glb_path ?? null, modelRow?.model_usdz_path ?? null]),
    safely(images, shades.map((s) => s.swatch_path)),
  ]);
  const glbUrl = modelRow && fileUrls[modelRow.model_glb_path];
  const model: ProductModel | null = glbUrl
    ? { src: glbUrl, iosSrc: (modelRow.model_usdz_path && fileUrls[modelRow.model_usdz_path]) || null, placement: modelRow.model_ar_placement }
    : null;
  return assertPriceFree(
    {
      moqQty: row.moq_qty,
      packQty: row.pack_qty,
      shades: shades.map((s): MtoShade => ({ id: s.id, name: s.name, hex: s.hex, photo: (s.swatch_path && photoUrls[s.swatch_path]) || null })),
      video: (row.video_path && fileUrls[row.video_path]) || null,
      guide: (row.manual_path && fileUrls[row.manual_path]) || null,
      model,
    },
    'product extras',
  );
}

export const loadStaffExtras = (productId: string) =>
  fromView(
    'staff',
    productId,
    (paths) => signMediaPaths('product-files', paths),
    (paths) => signMediaPaths(PRODUCT_IMAGES_BUCKET, paths),
  );

export const loadDealerExtras = (productId: string) => fromView('dealer', productId, signDealerFiles, signDealerImages);

/** The shade library with signed swatch photos, for manage_products. Null when migration 057 is not there yet. */
export async function loadShadeLibrary(): Promise<LibraryShade[] | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('list_mto_shades');
  if (error) {
    report('list_mto_shades', error);
    return null;
  }
  const rows = (data ?? []) as (ShadeRow & { is_active: boolean; products: number })[];
  const urls = await safely((p) => signMediaPaths(PRODUCT_IMAGES_BUCKET, p), rows.map((r) => r.swatch_path));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    hex: r.hex,
    swatchPath: r.swatch_path,
    swatchUrl: (r.swatch_path && urls[r.swatch_path]) || null,
    isActive: r.is_active,
    products: r.products,
  }));
}

const NO_PRODUCT = '00000000-0000-0000-0000-000000000000';

type EditRow = {
  moq_qty?: number | null;
  pack_qty?: number | null;
  made_to_order?: boolean;
  shade_ids?: string[];
  video_path: string | null;
  manual_path: string | null;
  /** Absent until 064 has run. */
  model_glb_path?: string | null;
  model_usdz_path?: string | null;
  model_ar_placement?: ModelPlacement;
};

/**
 * What the add / edit screens start from; `productId` null = a new product. Null when the database cannot answer, and a
 * form that gets null shows no extras controls, so it can never save blanks over values it did not load.
 */
export async function loadEditExtras(productId: string | null, full: boolean): Promise<EditExtras | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_product_extras', { p_product_id: productId ?? NO_PRODUCT });
  if (error) {
    report('get_product_extras', error);
    return null;
  }
  const row = data as EditRow;
  const [urls, library] = await Promise.all([
    safely((p) => signMediaPaths('product-files', p), [row.video_path, row.manual_path, row.model_glb_path ?? null, row.model_usdz_path ?? null]),
    full ? loadShadeLibrary() : Promise.resolve([]),
  ]);
  const file = (path: string | null): StoredFile | null => (path ? { path, url: urls[path] ?? null } : null);
  return {
    full,
    moqQty: row.moq_qty ?? null,
    packQty: row.pack_qty ?? null,
    madeToOrder: Boolean(row.made_to_order),
    shadeIds: row.shade_ids ?? [],
    video: file(row.video_path),
    guide: file(row.manual_path),
    model:
      row.model_glb_path === undefined
        ? null
        : { glb: file(row.model_glb_path), usdz: file(row.model_usdz_path ?? null), placement: row.model_ar_placement ?? 'floor' },
    library: library ?? [],
  };
}
