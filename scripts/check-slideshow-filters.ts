/*
 * Pure unit checks for Batch 3 slideshow filters, brand lock, all 4 MRP zero-price guards,
 * coverage fix, colour-photo matching, "Standard" exclusion, public tags, cookie codec,
 * and 0-match handling. Zero DB, zero browser, zero network:
 *   npx tsx scripts/check-slideshow-filters.ts
 */
import assert from 'node:assert/strict';
import { slideshowFilterSchema } from '../src/lib/kiosk-filter-schema';
import {
  DEFAULT_SLIDESHOW_FILTER,
  SLIDESHOW_COOKIE_MAX_AGE_S,
  SLIDESHOW_MAX_SLIDES,
  formatSlideshowCount,
  isPublicSlideshowTag,
} from '../src/lib/kiosk-shared';
import {
  buildSlideshowHighlights,
  resolveSlideshowPool,
  sanitizeSlideshowFilter,
  type RawProductForSlideshow,
  type RawVariantForSlideshow,
  type SlideshowMrpEntry,
} from '../src/lib/kiosk-resolve';
import { decodeSlideshowFilterCookie, encodeSlideshowFilterCookie } from '../src/lib/kiosk-cookie-codec';

process.env.VISIT_COOKIE_SECRET = 'unit-test-secret-key-at-least-32-chars-long!!';

let checks = 0;
const ok = (cond: unknown, msg: string) => {
  checks++;
  assert.ok(cond, msg);
};
const eq = <T>(actual: T, expected: T, msg: string) => {
  checks++;
  assert.deepEqual(actual, expected, msg);
};

const NOW = Date.parse('2026-12-22T12:00:00Z');
const RECENT = '2026-12-15T12:00:00Z'; // 7 days ago
const OLD = '2026-10-01T12:00:00Z'; // 82 days ago

const products: RawProductForSlideshow[] = [
  {
    id: 'p-vesla-chair',
    name: 'Lusso Dining Chair',
    brand: 'WESTLA',
    sub_brand: null,
    categories: ['Dining Chair'],
    description: 'Sculpted dining chair with tapered steel legs and upholstered seat.',
    specs: { availability: 'Ready stock', frame_material: 'Steel', dimensions: 'W 48 x D 52 x H 84 cm' },
    pieces_per_set: 1,
    tags: ['stackable', 'price-tbc'],
    created_at: RECENT,
    updated_at: RECENT,
  },
  {
    id: 'p-vesla-bare',
    name: 'Minimal Stool',
    brand: 'WESTLA',
    sub_brand: null,
    categories: [],
    description: null,
    specs: { availability: 'Limited stock' }, // NO other specs, colour is "Standard" -> MUST STILL QUALIFY!
    pieces_per_set: 1,
    tags: ['internal-note-only'],
    created_at: OLD,
    updated_at: OLD,
  },
  {
    id: 'p-vesla-oos',
    name: 'Sold Out Bench',
    brand: 'WESTLA',
    sub_brand: null,
    categories: ['Bench'],
    description: null,
    specs: { availability: 'Out of stock' },
    pieces_per_set: 1,
    tags: ['stackable'],
    created_at: RECENT,
    updated_at: RECENT,
  },
  {
    id: 'p-ww-table',
    name: 'Teak Bistro Table',
    brand: 'WONDERWOOD',
    sub_brand: null,
    categories: ['Tables', 'Outdoor'],
    description: 'Compact teak table designed for cafes and verandas.',
    specs: { availability: 'Made to order', frame_material: 'Solid teak' },
    pieces_per_set: 1,
    tags: ['stackable', 'outdoor'],
    created_at: OLD,
    updated_at: OLD,
  },
  {
    id: 'p-ww-nophoto',
    name: 'Ghost Chair',
    brand: 'WONDERWOOD',
    sub_brand: null,
    categories: ['Dining Chair'],
    description: null,
    specs: { availability: 'Ready stock' },
    pieces_per_set: 1,
    tags: [],
    created_at: RECENT,
    updated_at: RECENT,
  },
  {
    id: 'p-gen-sofa',
    name: 'Verona Sofa',
    brand: 'GENERAL',
    sub_brand: null,
    categories: ['Sofa'],
    description: null,
    specs: {
      availability: 'Ready stock',
      out_of_stock_variants: ['99999999-9999-4999-8999-999999999999'], // Red is OOS -> skipped in Colour filter & matching!
    },
    pieces_per_set: 1,
    tags: ['outdoor'],
    created_at: OLD,
    updated_at: OLD,
  },
];

const variants: RawVariantForSlideshow[] = [
  { id: 'v-vc-walnut', product_id: 'p-vesla-chair', color_name: 'Walnut', color_hex: '#6B4226', images: ['products/vc-walnut.webp'], is_hero: true, is_active: true },
  { id: 'v-vc-emerald', product_id: 'p-vesla-chair', color_name: 'Emerald', color_hex: '#163C2B', images: ['products/vc-emerald.webp'], is_hero: false, is_active: true },
  { id: 'v-vb-std', product_id: 'p-vesla-bare', color_name: 'Standard', color_hex: null, images: ['products/vb-std.webp'], is_hero: true, is_active: true },
  { id: 'v-vo-walnut', product_id: 'p-vesla-oos', color_name: 'Walnut', color_hex: '#6B4226', images: ['products/vo-walnut.webp'], is_hero: true, is_active: true },
  { id: 'v-wt-natural', product_id: 'p-ww-table', color_name: 'Natural', color_hex: '#C49A6C', images: ['products/wt-natural.webp'], is_hero: true, is_active: true },
  { id: 'v-wt-emerald', product_id: 'p-ww-table', color_name: 'Emerald', color_hex: '#163C2B', images: ['products/wt-emerald.webp'], is_hero: false, is_active: true },
  { id: 'v-wt-nophoto', product_id: 'p-ww-table', color_name: 'Cobalt', color_hex: '#0047AB', images: [], is_hero: false, is_active: true },
  { id: 'v-wg-none', product_id: 'p-ww-nophoto', color_name: 'Ivory', color_hex: '#FFFFF0', images: ['placeholder.png'], is_hero: true, is_active: true },
  { id: 'v-gen-grey', product_id: 'p-gen-sofa', color_name: 'Grey', color_hex: '#888888', images: ['products/gen-grey.webp'], is_hero: true, is_active: true },
  { id: '99999999-9999-4999-8999-999999999999', product_id: 'p-gen-sofa', color_name: 'Crimson', color_hex: '#9B3A33', images: ['products/gen-red.webp'], is_hero: false, is_active: true },
  { id: 'v-gen-inact', product_id: 'p-gen-sofa', color_name: 'Mustard', color_hex: '#D4AF37', images: ['products/gen-mustard.webp'], is_hero: false, is_active: false },
];

// Effective MRP map (strictly products_mrp + variant price_delta; NEVER dp_price)
const mrpMap = new Map<string, SlideshowMrpEntry>([
  ['p-vesla-chair', { mrpPrice: 10000, variantDeltas: new Map([['v-vc-walnut', 0], ['v-vc-emerald', 2500]]) }], // Walnut 10,000; Emerald 12,500
  ['p-vesla-bare', { mrpPrice: 4000, variantDeltas: new Map([['v-vb-std', 0]]) }], // 4,000
  ['p-ww-table', { mrpPrice: 20000, variantDeltas: new Map([['v-wt-natural', 0], ['v-wt-emerald', 5000]]) }], // Natural 20,000; Emerald 25,000
  ['p-gen-sofa', { mrpPrice: 50000, variantDeltas: new Map([['v-gen-grey', 0]]) }], // 50,000
]);

const PRICE_KEY_RE = /(^|_)(dp|mrp|price|prices|delta|gst|markup|rate|surcharge)(_|$)|price|cost|surcharge|loose_?pct/i;
function assertNoPriceKeys(obj: unknown, label: string) {
  checks++;
  const walk = (v: unknown, path: string) => {
    if (Array.isArray(v)) {
      v.forEach((item, i) => walk(item, `${path}[${i}]`));
      return;
    }
    if (v && typeof v === 'object') {
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        assert.ok(!PRICE_KEY_RE.test(k), `${label}: forbidden price key "${k}" at ${path}`);
        walk(val, `${path}.${k}`);
      }
    }
  };
  walk(obj, label);
}

// 1. Zod schema parsing & formatting
{
  const parsed = slideshowFilterSchema.parse({
    brand: 'WESTLA',
    categories: ['Dining Chair'],
    colour: '  Walnut  ',
    availability: ['Ready stock'],
    recentlyAdded: true,
    tags: ['stackable'],
    mrp: { min: '12,000', max: '' },
  });
  eq(parsed.colour, 'Walnut', 'trims colour');
  eq(parsed.mrp, { min: 12000, max: null }, 'parses formatted MRP string and blank max');
  eq(formatSlideshowCount(0), '0 products', 'zero count label');
  eq(formatSlideshowCount(1), '1 product', 'singular count label');
  eq(formatSlideshowCount(34), '34 products', 'plural count label');
  ok(SLIDESHOW_MAX_SLIDES === 200, 'max slides raised to 200');
  ok(!slideshowFilterSchema.safeParse({ availability: ['Out of stock'] }).success, 'Out of stock rejected by schema');
}

// 2. Coverage fix + exclusions ("Standard", OOS product, OOS colour, photo-less colour, inactive colour, placeholder photo)
{
  const res = resolveSlideshowPool(products, variants, DEFAULT_SLIDESHOW_FILTER, {
    lockedBrand: null,
    priced: false,
    nowMs: NOW,
  });
  eq(
    res.entries.map((e) => e.productId).sort(),
    ['p-gen-sofa', 'p-vesla-bare', 'p-vesla-chair', 'p-ww-table'],
    'bare product with only name + photo + Standard colour + stock now qualifies; OOS & placeholder excluded',
  );
  eq(res.preview.total, 4, 'preview total equals exact slides length');
  eq(res.preview.poolTotal, 4, 'poolTotal matches');
  eq(res.resultBrands, ['WESTLA', 'WONDERWOOD', 'GENERAL'], 'multiple brands in result');

  const colourNames = res.preview.colours.map((c) => c.name);
  ok(!colourNames.includes('Standard'), '"Standard" is excluded from Colour filter');
  ok(!colourNames.includes('Cobalt'), 'photo-less colour is excluded');
  ok(!colourNames.includes('Crimson'), 'out-of-stock colour is excluded');
  ok(!colourNames.includes('Mustard'), 'inactive colour is excluded');
  ok(colourNames.includes('Walnut') && colourNames.includes('Emerald') && colourNames.includes('Grey') && colourNames.includes('Natural'), 'valid colours are offered');

  const bareEntry = res.entries.find((e) => e.productId === 'p-vesla-bare')!;
  eq(bareEntry.colours, [], 'generic "Standard" colour omitted from slide swatches');
  eq(bareEntry.highlights, [{ label: 'Availability', value: 'Limited stock' }], 'bare product shows only real stored availability (no fake defaults)');
  eq(buildSlideshowHighlights({}, 1), [], 'product with no specs recorded yields empty highlights');
}

// 3. Colour filter matches only products offering it AND displays that colour's own photo
{
  const res = resolveSlideshowPool(products, variants, { colour: 'Emerald' }, {
    lockedBrand: null,
    priced: false,
    nowMs: NOW,
  });
  eq(res.preview.total, 2, 'Emerald matches 2 products');
  const vc = res.entries.find((e) => e.productId === 'p-vesla-chair')!;
  const wt = res.entries.find((e) => e.productId === 'p-ww-table')!;
  eq(vc.photoPath, 'products/vc-emerald.webp', 'displays Emerald photo for Lusso Dining Chair (not hero Walnut)');
  eq(wt.photoPath, 'products/wt-emerald.webp', 'displays Emerald photo for Teak Bistro Table (not hero Natural)');

  // Forged generic or OOS colour cannot match
  const stdTry = resolveSlideshowPool(products, variants, { colour: 'Standard' }, { lockedBrand: null, priced: false, nowMs: NOW });
  eq(stdTry.preview.total, 4, 'generic colour "Standard" sanitized away before matching');
  const oosTry = resolveSlideshowPool(products, variants, { colour: 'Crimson' }, { lockedBrand: null, priced: false, nowMs: NOW });
  eq(oosTry.preview.total, 0, 'out-of-stock colour matches 0 products');
}

// 4. Brand-lock enforcement (VESLA visit ignores rival brand sent by client; options come strictly from VESLA)
{
  const res = resolveSlideshowPool(
    products,
    variants,
    { brand: 'WONDERWOOD' }, // forged rival brand
    { lockedBrand: 'WESTLA', priced: false, nowMs: NOW },
  );
  eq(res.filter.brand, 'WESTLA', 'lockedBrandView overrides forged client brand');
  eq(res.preview.lockedBrand, 'WESTLA', 'preview signals locked brand');
  eq(res.preview.brands, ['WESTLA'], 'only VESLA offered in locked brand selector');
  ok(res.entries.every((e) => e.brand === 'WESTLA'), 'every played slide belongs strictly to VESLA');
  ok(!res.preview.categories.some((c) => c.value === 'Sofa' || c.value === 'Outdoor'), 'no rival categories leak into locked options');
  ok(!res.preview.colours.some((c) => c.name === 'Grey' || c.name === 'Natural'), 'no rival colours leak into locked options');
  eq(res.resultBrands, ['WESTLA'], 'single brand result hides playback brand switcher');
}

// 5. All 4 MRP zero-price guards
{
  // Unpriced viewer sending a forged MRP range -> dropped before querying, identical results, ZERO `mrp` key!
  const baseline = resolveSlideshowPool(products, variants, DEFAULT_SLIDESHOW_FILTER, {
    lockedBrand: null,
    priced: false,
    nowMs: NOW,
  });
  const forged = resolveSlideshowPool(
    products,
    variants,
    { mrp: { min: 999999, max: 1000000 } },
    { lockedBrand: null, priced: false, nowMs: NOW },
    mrpMap, // even if someone passed a map, guard #1 refuses to read it!
  );
  eq(forged.preview.total, baseline.preview.total, 'forged MRP range produces identical count when unpriced');
  eq(forged.entries.map((e) => e.productId), baseline.entries.map((e) => e.productId), 'forged MRP range produces identical slides when unpriced');
  ok(!('mrp' in forged.filter), 'unpriced sanitized filter has NO mrp key');
  ok(!('mrp' in forged.preview), 'unpriced preview payload has NO mrp key');
  assertNoPriceKeys(forged.preview, 'unpriced preview');
  assertNoPriceKeys(forged.entries, 'unpriced slides');

  // Priced viewer: returns pool min/max hints & filters by products_mrp + shown colour's price_delta
  const pricedAll = resolveSlideshowPool(products, variants, DEFAULT_SLIDESHOW_FILTER, {
    lockedBrand: null,
    priced: true,
    nowMs: NOW,
  }, mrpMap);
  eq(pricedAll.preview.mrp, { min: 4000, max: 50000 }, 'priced preview returns exact hero-variant MRP bounds');
  assertNoPriceKeys(pricedAll.entries, 'priced slides remain 100% price-free during playback');

  // Filter by colour Emerald + MRP range [12000, 15000]:
  // Lusso Chair Emerald is 10,000 + 2,500 = 12,500 (matches!), Teak Table Emerald is 20,000 + 5,000 = 25,000 (excluded!).
  const pricedEmerald = resolveSlideshowPool(
    products,
    variants,
    { colour: 'Emerald', mrp: { min: 12000, max: 15000 } },
    { lockedBrand: null, priced: true, nowMs: NOW },
    mrpMap,
  );
  eq(pricedEmerald.entries.map((e) => e.productId), ['p-vesla-chair'], 'matches MRP strictly with shown colour price_delta');
  eq(pricedEmerald.entries[0].photoPath, 'products/vc-emerald.webp', 'keeps shown Emerald photo');
  eq(pricedEmerald.preview.mrp, { min: 4000, max: 50000 }, 'pool MRP hint stays consistent with other pool options');
  assertNoPriceKeys(pricedEmerald.entries, 'filtered slides carry zero price keys');

  // Inverted MRP range yields 0 matches cleanly (no silent swap).
  const inverted = resolveSlideshowPool(
    products,
    variants,
    { mrp: { min: 40000, max: 10000 } },
    { lockedBrand: null, priced: true, nowMs: NOW },
    mrpMap,
  );
  eq(inverted.preview.total, 0, 'inverted MRP range returns 0 matches');
}

// 6. Recently added toggle + public tags vs internal notes
{
  ok(!isPublicSlideshowTag('price-tbc'), 'price-tbc rejected as internal tag');
  ok(!isPublicSlideshowTag('internal-note-only'), 'internal-note rejected');
  ok(!isPublicSlideshowTag('MRP check'), 'MRP tag rejected');
  ok(isPublicSlideshowTag('stackable'), 'stackable allowed as public tag');

  const mixedDates = resolveSlideshowPool(products, variants, DEFAULT_SLIDESHOW_FILTER, {
    lockedBrand: null,
    priced: false,
    nowMs: NOW,
  });
  ok(mixedDates.preview.recentAvailable === true, 'recentAvailable true when 0 < recent < poolTotal');
  eq(mixedDates.preview.recentCount, 1, '1 qualifying product is recent');
  eq(mixedDates.preview.tags.map((t) => t.value), ['outdoor', 'stackable'], 'only public tags shared by >= 2 products offered');

  const recentOnly = resolveSlideshowPool(products, variants, { recentlyAdded: true }, {
    lockedBrand: null,
    priced: false,
    nowMs: NOW,
  });
  eq(recentOnly.entries.map((e) => e.productId), ['p-vesla-chair'], 'recentlyAdded narrows accurately');

  // Forged internal tag dropped so attacker cannot probe internal notes
  const probeTag = sanitizeSlideshowFilter({ tags: ['price-tbc', 'stackable'] }, { lockedBrand: null, priced: false });
  eq(probeTag.tags, ['stackable'], 'internal tag stripped before querying');

  // Same creation date on every product -> recentAvailable must be false
  const sameDateProducts = products.map((p) => ({ ...p, created_at: OLD }));
  const sameDateRes = resolveSlideshowPool(sameDateProducts, variants, DEFAULT_SLIDESHOW_FILTER, {
    lockedBrand: null,
    priced: false,
    nowMs: NOW,
  });
  ok(sameDateRes.preview.recentAvailable === false, 'recentAvailable false when every product shares one date');
}

// 7. Filtering happens BEFORE capping at 200 (250 matching -> capped to 200; narrow filter reaches items beyond index 200!)
{
  const manyProducts: RawProductForSlideshow[] = Array.from({ length: 240 }, (_, i) => ({
    id: `p-${String(i).padStart(3, '0')}`,
    name: `Product ${i}`,
    brand: i >= 220 ? 'WONDERWOOD' : 'WESTLA',
    sub_brand: null,
    categories: i >= 220 ? ['Accent Chair'] : ['Dining Chair'],
    description: null,
    specs: { availability: 'Ready stock' },
    pieces_per_set: 1,
    tags: [],
    created_at: new Date(NOW - i * 60_000).toISOString(),
    updated_at: new Date(NOW - i * 60_000).toISOString(),
  }));
  const manyVariants: RawVariantForSlideshow[] = manyProducts.map((p) => ({
    id: `v-${p.id}`,
    product_id: p.id,
    color_name: 'Standard',
    color_hex: null,
    images: [`products/${p.id}.webp`],
    is_hero: true,
    is_active: true,
  }));

  const uncappedAll = resolveSlideshowPool(manyProducts, manyVariants, DEFAULT_SLIDESHOW_FILTER, { lockedBrand: null, priced: false, nowMs: NOW });
  eq(uncappedAll.preview.total, 200, 'caps at exactly 200 slides');
  ok(uncappedAll.preview.capped, 'marks capped=true when > 200 match');

  const beyond200 = resolveSlideshowPool(manyProducts, manyVariants, { brand: 'WONDERWOOD', categories: ['Accent Chair'] }, { lockedBrand: null, priced: false, nowMs: NOW });
  eq(beyond200.preview.total, 20, 'filters BEFORE capping so products past index 200 are found');
  ok(!beyond200.preview.capped, 'capped=false when filtered count <= 200');
}

// 8. Signed HttpOnly filter cookie codec (HMAC, user binding, tamper resistance, 12h TTL)
{
  const uidA = '11111111-1111-4111-8111-111111111111';
  const uidB = '22222222-2222-4222-8222-222222222222';
  const sample = {
    brand: 'WESTLA' as const,
    categories: ['Dining Chair'],
    colour: 'Walnut',
    availability: ['Ready stock' as const],
    recentlyAdded: true,
    tags: ['stackable'],
    mrp: { min: 5000, max: 25000 },
  };
  const cookie = encodeSlideshowFilterCookie(uidA, sample, NOW);
  eq(decodeSlideshowFilterCookie(cookie, uidA, NOW), sample, 'round-trips valid cookie for owning user');
  eq(decodeSlideshowFilterCookie(cookie, uidB, NOW), null, 'rejects cookie for a different user ID');
  eq(decodeSlideshowFilterCookie(`${cookie}x`, uidA, NOW), null, 'rejects tampered signature');
  eq(decodeSlideshowFilterCookie(cookie, uidA, NOW + SLIDESHOW_COOKIE_MAX_AGE_S * 1000 + 1000), null, 'rejects expired cookie (> 12 h)');
  eq(decodeSlideshowFilterCookie('garbage', uidA, NOW), null, 'rejects malformed cookie');
}

console.log(`slideshow-filters: ${checks} checks passed.`);
