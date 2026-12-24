/*
 * Migration 057: MOQ and carton quantity as numbers, made-to-order shades, product video, assembly guide; 064: 3D model.
 * Client-safe.
 * Nothing here is a price, and no key may look like one (price-guard walks these payloads).
 */

export const PRODUCT_FILES_BUCKET = 'product-files';
export const VIDEO_MAX_BYTES = 25 * 1024 * 1024;
/** The bucket allows 25 MB for any file; a guide is held to less so it opens on a phone. */
export const GUIDE_MAX_BYTES = 10 * 1024 * 1024;
export const MODEL_MAX_BYTES = 25 * 1024 * 1024;
export const MAX_SHADES_PER_PRODUCT = 60;

export type MtoShade = { id: string; name: string; hex: string | null; photo: string | null };

export type ModelPlacement = 'floor' | 'wall';

/**
 * A product's 3D model (064). Both are direct signed Storage links, never an app route: Android and iPhone open them in their own
 * room viewer, which has no session here. Nothing may fetch them before the person opens the viewer.
 */
export type ProductModel = { src: string; iosSrc: string | null; placement: ModelPlacement };

/** What a product page shows. `video` and `guide` are signed links. */
export type ProductExtras = {
  moqQty: number | null;
  packQty: number | null;
  shades: MtoShade[];
  video: string | null;
  guide: string | null;
  model: ProductModel | null;
};

export type StoredFile = { path: string; url: string | null };

export type LibraryShade = {
  id: string;
  name: string;
  hex: string | null;
  swatchPath: string | null;
  swatchUrl: string | null;
  isActive: boolean;
  products: number;
};

/** What an edit screen starts from. `full` = manage_products; without it only the files exist. */
export type EditExtras = {
  full: boolean;
  moqQty: number | null;
  packQty: number | null;
  madeToOrder: boolean;
  shadeIds: string[];
  video: StoredFile | null;
  guide: StoredFile | null;
  /** Null while the database has no 064: the form then offers no 3D model. */
  model: { glb: StoredFile | null; usdz: StoredFile | null; placement: ModelPlacement } | null;
  library: LibraryShade[];
};

/** A file name the database path rule accepts, kept so people see what they uploaded. */
export function fileSlug(name: string): string {
  const stem = name.replace(/\.[^.]*$/, '');
  return stem.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 60).replace(/-+$/, '') || 'file';
}

export const fileNameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** Carton quantity counts the unit the product is sold in: sets when a piece of stock is a set. */
export function packLabel(qty: number, piecesPerSet: number): string {
  const unit = piecesPerSet > 1 ? (qty === 1 ? 'set' : 'sets') : qty === 1 ? 'pc' : 'pcs';
  return `${qty} ${unit} / carton`;
}
