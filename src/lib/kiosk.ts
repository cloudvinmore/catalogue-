import 'server-only';
import { getHeroBannerSlides } from '@/lib/catalogue';
import { parseBrand } from '@/lib/catalogue-shared';
import type { KioskSlide, KioskSpecHighlight } from '@/lib/kiosk-shared';
import { assertPriceFree } from '@/lib/price-guard';
import { signImagePaths } from '@/lib/products';
import { SPEC_DEFAULTS, specPriceProblem, specRows, type SpecKey } from '@/lib/specs';
import { createClient } from '@/lib/supabase/server';
import type { Brand } from '@/lib/types';

/*
 * What the Showroom Kiosk shows. Price-free for EVERY role, the owner included: it never asks who is looking, reads only
 * products_public / product_variants_public (no price column) and the Home banners, and passes assertPriceFree on the way out.
 */

const PRODUCTS = 48; // the most recently added or changed pieces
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

async function productSlides(): Promise<KioskSlide[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('products_public')
    .select('id, name, brand, sub_brand, categories, specs, pieces_per_set')
    .order('updated_at', { ascending: false })
    .order('id')
    .limit(PRODUCTS);
  if (error) {
    console.error('[kiosk] products', error.code, error.message);
    return [];
  }
  const products = (data ?? []) as {
    id: string;
    name: string;
    brand: string;
    sub_brand: string | null;
    categories: string[] | null;
    specs: Record<string, unknown> | null;
    pieces_per_set: number | null;
  }[];
  if (!products.length) return [];

  const { data: variantRows } = await supabase
    .from('product_variants_public')
    .select('product_id, color_name, color_hex, images, is_hero')
    .in('product_id', products.map((p) => p.id))
    .order('is_hero', { ascending: false });
  const variants = (variantRows ?? []) as { product_id: string; color_name: string; color_hex: string | null; images: string[] }[];
  const byProduct = new Map<string, typeof variants>();
  for (const v of variants) byProduct.set(v.product_id, [...(byProduct.get(v.product_id) ?? []), v]);

  const photoOf = (id: string) => byProduct.get(id)?.find((v) => v.images.length)?.images[0] ?? null; // hero colour first
  const urls = await signImagePaths(products.flatMap((p) => photoOf(p.id) ?? []));

  return products.flatMap((p): KioskSlide[] => {
    const photo = photoOf(p.id);
    const url = photo ? urls[photo] : undefined;
    if (!url) return []; // nothing to look at
    const brand: Brand = parseBrand(p.brand) ?? 'GENERAL';
    const colours = (byProduct.get(p.id) ?? []).map((v) => ({ name: v.color_name, hex: v.color_hex }));
    const highlights = buildHighlights(p.specs, Number(p.pieces_per_set ?? 1));
    return [
      {
        kind: 'product',
        key: p.id,
        name: p.name,
        brand,
        subBrand: p.sub_brand ?? null,
        category: p.categories?.[0] ?? null,
        url,
        colours,
        highlights,
      },
    ];
  });
}

/** Uploaded Home banners spread between the products. */
export async function getKioskSlides(): Promise<KioskSlide[]> {
  const [products, bothHero, westlaHero, wonderwoodHero] = await Promise.all([
    productSlides(),
    getHeroBannerSlides('BOTH'),
    getHeroBannerSlides('WESTLA'),
    getHeroBannerSlides('WONDERWOOD'),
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

  const slides: KioskSlide[] = [];
  let next = 0;
  products.forEach((p, i) => {
    if (i % BANNER_EVERY === 0 && next < banners.length) slides.push(banners[next++]);
    slides.push(p);
  });
  slides.push(...banners.slice(next));
  return assertPriceFree(slides, 'kiosk');
}
