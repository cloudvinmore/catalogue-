import 'server-only';
import { signDealerFiles, signDealerImages } from '@/lib/dealer/media';
import { assertPriceFree } from '@/lib/price-guard';
import type { EditExtras, LibraryShade, MtoShade, ProductExtras, StoredFile } from '@/lib/product-extras-shared';
import { PRODUCT_IMAGES_BUCKET } from '@/lib/products';
import { signMediaPaths } from '@/lib/storage-urls';
import { createClient } from '@/lib/supabase/server';

/*
 * Reads for migration 057. Code may reach production before the SQL does, so a missing view or function means "no extras",
 * never an error page. Staff links are signed with the person's own session; dealer links by the service role, only for
 * paths the `dealer_product_extras` view returned to this request.
 */

const MISSING = new Set(['PGRST202', 'PGRST205', '42P01', '42883']);
const report = (where: string, error: { code?: string; message: string }) => {
  if (!MISSING.has(error.code ?? '')) console.error(`[product extras] ${where}: ${error.message}`);
};

type ShadeRow = { id: string; name: string; hex: string | null; swatch_path: string | null };
type ViewRow = { moq_qty: number | null; pack_qty: number | null; video_path: string | null; manual_path: string | null; shades: ShadeRow[] | null };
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

async function fromView(view: 'product_extras_public' | 'dealer_product_extras', productId: string, files: Signer, images: Signer): Promise<ProductExtras | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from(view).select(COLS).eq('product_id', productId).maybeSingle();
  if (error) report(view, error);
  if (!data) return null;
  const row = data as unknown as ViewRow;
  const shades = row.shades ?? [];
  const [fileUrls, photoUrls] = await Promise.all([
    safely(files, [row.video_path, row.manual_path]),
    safely(images, shades.map((s) => s.swatch_path)),
  ]);
  return assertPriceFree(
    {
      moqQty: row.moq_qty,
      packQty: row.pack_qty,
      shades: shades.map((s): MtoShade => ({ id: s.id, name: s.name, hex: s.hex, photo: (s.swatch_path && photoUrls[s.swatch_path]) || null })),
      video: (row.video_path && fileUrls[row.video_path]) || null,
      guide: (row.manual_path && fileUrls[row.manual_path]) || null,
    },
    'product extras',
  );
}

export const loadStaffExtras = (productId: string) =>
  fromView(
    'product_extras_public',
    productId,
    (paths) => signMediaPaths('product-files', paths),
    (paths) => signMediaPaths(PRODUCT_IMAGES_BUCKET, paths),
  );

export const loadDealerExtras = (productId: string) => fromView('dealer_product_extras', productId, signDealerFiles, signDealerImages);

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

type EditRow = { moq_qty?: number | null; pack_qty?: number | null; made_to_order?: boolean; shade_ids?: string[]; video_path: string | null; manual_path: string | null };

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
    safely((p) => signMediaPaths('product-files', p), [row.video_path, row.manual_path]),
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
    library: library ?? [],
  };
}
