import 'server-only';
import { getHeroBannerSlides } from '@/lib/catalogue';
import { brandsForView, parseBrand, type BrandView } from '@/lib/catalogue-shared';
import type { KioskSlide, KioskSpecHighlight, ShowcasePayload, ShowcaseSlide } from '@/lib/kiosk-shared';
import { assertPriceFree } from '@/lib/price-guard';
import { signImagePaths } from '@/lib/products';
import { SPEC_DEFAULTS, specPriceProblem, specRows, type SpecKey } from '@/lib/specs';
import { createClient } from '@/lib/supabase/server';
import type { Brand } from '@/lib/types';

/*
 * What the Showroom Kiosk shows. Price-free for EVERY role, the owner included: it never asks who is looking, reads only
 * products_public / product_variants_public (no price column) and the Home banners, and passes assertPriceFree on the way out.
 */

const BANNER_EVERY = 4;

const KIOSK_SPEC_PRIORITY = ['dimensions', 'frame_material', 'finish', 'availability', 'moq', 'packing', 'leg_base', 'weight', 'warranty', 'manufacturer'] as const;
const KIOSK_SPEC_LABEL: Record<string, string> = {
  dimensions: 'Dimensions',
  frame_material: 'Material',
  finish: 'Finish',
  warranty: 'Warranty',
  availability: 'Availability',
  moq: 'MOQ',
  packing: 'Packing',
  manufacturer: 'Manufacturer',
  leg_base: 'Base',
  weight: 'Weight',
};

function buildHighlights(specs: Record<string, unknown> | null | undefined, piecesPerSet: number): KioskSpecHighlight[] {
  // The stock defaults (warranty label, Vinmore) say nothing on a display: only what the product itself records.
  const safeRows = specRows(specs).filter((r) => !specPriceProblem(r.label, r.value) && r.value !== SPEC_DEFAULTS[r.key as SpecKey]);
  const byKey = new Map(safeRows.map((r) => [r.key, r]));
  const ordered: KioskSpecHighlight[] = [];
  const used = new Set<string>();

  for (const key of KIOSK_SPEC_PRIORITY) {
    const row = byKey.get(key);
    if (!row) continue;
    used.add(key);
    ordered.push({ label: KIOSK_SPEC_LABEL[key] ?? row.label, value: row.value });
    if (ordered.length >= 4) return ordered;
  }

  for (const row of safeRows) {
    if (used.has(row.key)) continue;
    ordered.push({ label: row.label, value: row.value });
    if (ordered.length >= 4) return ordered;
  }

  if (piecesPerSet > 1 && ordered.length < 4) {
    ordered.push({ label: 'Set', value: `${piecesPerSet} pieces` });
  }
  return ordered;
}

/** A stored photo path that is a real file: not empty and not a stand-in picture. */
function isRealImagePath(path: unknown): path is string {
  if (typeof path !== 'string') return false;
  const p = path.trim();
  if (!p || /placeholder|no[-_ ]?image|dummy|coming[-_ ]?soon/i.test(p)) return false;
  return /\.(webp|jpe?g|png|avif|gif)$/i.test(p);
}

/** Colour names that say nothing ("Default", "NA", "-"). A colour only counts as a detail when it names a real finish. */
const GENERIC_COLOUR = /^(default|standard|std|na|n\/a|none|null|undefined|nil|colou?r|colou?rs|as shown|as per image|as in image|multi|multicolou?r|-+|\.+)$/i;

/** One tidy sentence-sized line from a stored description, or null when it is too short to mean anything or looks like a price. */
function describe(raw: string | null | undefined): string | null {
  const text = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (text.length < 20 || specPriceProblem('Description', text)) return null;
  if (text.length <= 150) return text;
  const cut = text.slice(0, 150);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 100)).replace(/[\s,;:.-]+$/, '')}…`;
}

type ProductRow = {
  id: string;
  sku_code: string;
  name: string;
  brand: string;
  sub_brand: string | null;
  categories: string[] | null;
  description: string | null;
  specs: Record<string, unknown> | null;
  pieces_per_set: number | null;
};
type VariantRow = { product_id: string; color_name: string | null; color_hex: string | null; images: string[] | null };

const CANDIDATES = 120; // looked at, newest first, before the completeness filter
const MAX_SLIDES = 36;

/**
 * Complete products only: active and published (the views hold nothing else), in `view`'s pool (null = every brand), with a
 * real photo AND real details. A product with just a picture, or just a name, is never returned.
 *   details = a real description, OR at least two facts among: a recorded spec, a category, a real (non-generic) colour.
 * A single brand's pool holds only that brand (`brandsForView`). Price-free by construction.
 */
async function completeProducts(view: BrandView | null, limit: number): Promise<ShowcaseSlide[]> {
  const supabase = await createClient();
  let query = supabase
    .from('products_public')
    .select('id, sku_code, name, brand, sub_brand, categories, description, specs, pieces_per_set')
    .order('updated_at', { ascending: false })
    .order('id')
    .limit(CANDIDATES);
  if (view) query = query.in('brand', brandsForView(view));
  const { data, error } = await query;
  if (error) {
    console.error('[kiosk] products', error.code, error.message);
    return [];
  }
  const products = ((data ?? []) as ProductRow[]).filter((p) => p.name?.trim());
  if (!products.length) return [];

  const { data: variantRows } = await supabase
    .from('product_variants_public')
    .select('product_id, color_name, color_hex, images, is_hero')
    .in('product_id', products.map((p) => p.id))
    .order('is_hero', { ascending: false });
  const byProduct = new Map<string, VariantRow[]>();
  for (const v of (variantRows ?? []) as VariantRow[]) byProduct.set(v.product_id, [...(byProduct.get(v.product_id) ?? []), v]);

  // The hero colour's first real photo, else the first real photo of any colour.
  const photoOf = (id: string) => {
    for (const v of byProduct.get(id) ?? []) {
      const real = (v.images ?? []).find(isRealImagePath);
      if (real) return real;
    }
    return null;
  };

  const candidates = products.flatMap((p) => {
    const photo = photoOf(p.id);
    if (!photo) return [];
    const colours = (byProduct.get(p.id) ?? [])
      .filter((v) => v.color_name && v.color_name.trim() && !GENERIC_COLOUR.test(v.color_name.trim()))
      .map((v) => ({ name: v.color_name!.trim(), hex: v.color_hex }))
      .filter((c, i, all) => all.findIndex((o) => o.name.toLowerCase() === c.name.toLowerCase()) === i);
    const description = describe(p.description);
    const category = p.categories?.find((c) => c && c.trim())?.trim() ?? null;
    const highlights = buildHighlights(p.specs, Number(p.pieces_per_set ?? 1));
    const facts = highlights.length + (category ? 1 : 0) + (colours.length ? 1 : 0);
    if (!description && facts < 2) return []; // a picture and a name only: nothing to say about it
    return [{ p, photo, colours, description, category, highlights }];
  });
  if (!candidates.length) return [];

  const urls = await signImagePaths(candidates.map((c) => c.photo));
  return candidates
    .flatMap((c): ShowcaseSlide[] => {
      const url = urls[c.photo];
      if (!url) return []; // could not be signed: nothing to look at
      const brand: Brand = parseBrand(c.p.brand) ?? 'GENERAL';
      return [
        {
          key: c.p.id,
          sku: c.p.sku_code,
          name: c.p.name.trim(),
          brand,
          subBrand: c.p.sub_brand ?? null,
          category: c.category,
          description: c.description,
          url,
          colours: c.colours,
          highlights: c.highlights,
        },
      ];
    })
    .slice(0, limit); // newest first
}

/**
 * The idle showcase for `view`: exactly the pool the screen is on (the caller reads it from getBrandView, which already honours
 * Present mode's locked pool). Nothing outside `brandsForView(view)` is ever selected, so the rival brand cannot leak.
 */
export async function getShowcase(view: BrandView): Promise<ShowcasePayload> {
  const slides = await completeProducts(view, MAX_SLIDES);
  return assertPriceFree({ view, slides }, 'showcase');
}

const emptyHero: Awaited<ReturnType<typeof getHeroBannerSlides>> = { slides: [], delayMs: 0 };

async function productSlides(view: BrandView | null): Promise<KioskSlide[]> {
  const complete = await completeProducts(view, 48);
  return complete.map((p): KioskSlide => ({ kind: 'product', ...p }));
}

/**
 * Uploaded Home banners spread between the products. `view` is the catalogue the screen is locked to (an open customer visit, read
 * by the page from the session through `lockedBrandView`): only that brand's products and banners play. null = nothing is locked, so
 * every brand plays. The page passes a view, never the browser, so a kiosk cannot be asked for another brand.
 */
export async function getKioskSlides(view: BrandView | null = null): Promise<KioskSlide[]> {
  const pool = view ?? 'BOTH';
  const [products, bothHero, westlaHero, wonderwoodHero, generalHero] = await Promise.all([
    productSlides(view),
    pool === 'BOTH' ? getHeroBannerSlides('BOTH') : emptyHero,
    pool === 'BOTH' || pool === 'WESTLA' ? getHeroBannerSlides('WESTLA') : emptyHero,
    pool === 'BOTH' || pool === 'WONDERWOOD' ? getHeroBannerSlides('WONDERWOOD') : emptyHero,
    pool === 'GENERAL' ? getHeroBannerSlides('GENERAL') : emptyHero,
  ]);

  const banners: KioskSlide[] = [];
  const seenUrls = new Set<string>();
  const addCustom = (hero: Awaited<ReturnType<typeof getHeroBannerSlides>>, brand: Brand, prefix: string) => {
    hero.slides.forEach((s, i) => {
      if (seenUrls.has(s.url)) return;
      seenUrls.add(s.url);
      banners.push({
        kind: 'banner',
        key: `banner-${prefix}-${i}`,
        brand,
        url: s.url,
        media: s.kind,
        posterUrl: s.posterUrl,
        fx: s.fx,
        fy: s.fy,
      });
    });
  };

  // Brand pools first: All brands may repeat their banners, which then keep the brand's own label.
  addCustom(westlaHero, 'WESTLA', 'vesla');
  addCustom(wonderwoodHero, 'WONDERWOOD', 'wonderwud');
  addCustom(bothHero, 'GENERAL', 'all');
  addCustom(generalHero, 'GENERAL', 'general');

  const slides: KioskSlide[] = [];
  let next = 0;
  products.forEach((p, i) => {
    if (i % BANNER_EVERY === 0 && next < banners.length) slides.push(banners[next++]);
    slides.push(p);
  });
  slides.push(...banners.slice(next));
  return assertPriceFree(slides, 'kiosk');
}
