/**
 * Verification suite for the INDFURN Promotions Catalogue & Atomic Live Stock engine.
 * Runs purely offline (zero DB / Supabase Cloud reads or writes).
 *
 * Usage:
 *   npx tsx scripts/check-promo-stock.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_PROMO_SETTINGS,
  dealerPromoStockState,
  filterCatalogueRows,
  isPromoLiveForDealers,
  isPromoLiveForStaff,
  isPromoWindowOpen,
  normalizePromoSettings,
  promoProductStockState,
  promoStockLabel,
  resolveBannerSlideHref,
  type PromoSettings,
} from '../src/lib/promo-shared';
import { BRAND_VIEWS, parseBrandView, viewSlug } from '../src/lib/catalogue-shared';
import { dbMessage } from '../src/lib/db-messages';
import { matchPromoImportRows, parsePromoSheetMatrix, type CatalogProductCandidate } from './import-promo-stock';

// Exact regex from src/lib/price-guard.ts (verified below against the file so it never drifts).
const PRICE_KEY = /(^|_)(dp|mrp|price|prices|delta|gst|markup|rate|surcharge)(_|$)|price|cost|surcharge|loose_?pct/i;

function assertPriceFreePayload(value: unknown, label: string, allowedKey?: string) {
  if (typeof value === 'string') {
    assert.equal(value.includes('₹'), false, `Currency symbol ₹ leaked into ${label}`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertPriceFreePayload(v, `${label}[${i}]`, allowedKey));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if (key === 'specs') continue;
      if (key !== allowedKey && PRICE_KEY.test(key)) {
        throw new Error(`Price key "${key}" leaked into ${label}`);
      }
      assertPriceFreePayload(v, `${label}.${key}`, allowedKey);
    }
  }
}

let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log('\nChecking Promotions Catalogue & Atomic Live Stock invariants...\n');

// ---------------------------------------------------------------------------
// 1. Pool separation (zero mixing between regular brands and Promotions)
// ---------------------------------------------------------------------------
test('Pool filtering isolates Promotions from regular brand views', () => {
  const rows = [
    { id: '1', brand: 'WESTLA' as const, is_promo: false },
    { id: '2', brand: 'WONDERWOOD' as const, is_promo: false },
    { id: '3', brand: 'GENERAL' as const, is_promo: false },
    { id: '4', brand: 'WESTLA' as const, is_promo: true },
    { id: '5', brand: 'WONDERWOOD' as const, is_promo: true },
    { id: '6', brand: 'GENERAL' as const, is_promo: true },
  ];

  assert.deepEqual(
    filterCatalogueRows(rows, 'BOTH').map((r) => r.id),
    ['1', '2', '3'],
  );
  assert.deepEqual(
    filterCatalogueRows(rows, 'WESTLA').map((r) => r.id),
    ['1'],
  );
  assert.deepEqual(
    filterCatalogueRows(rows, 'WONDERWOOD').map((r) => r.id),
    ['2'],
  );
  assert.deepEqual(
    filterCatalogueRows(rows, 'GENERAL').map((r) => r.id),
    ['3'],
  );
  assert.deepEqual(
    filterCatalogueRows(rows, 'PROMO').map((r) => r.id),
    ['4', '5', '6'],
  );
});

test('BrandView slug & parsing map /catalogue?brand=promotions <-> PROMO', () => {
  assert.ok(BRAND_VIEWS.includes('PROMO'));
  assert.equal(viewSlug('PROMO'), 'promotions');
  assert.equal(parseBrandView('promotions'), 'PROMO');
  assert.equal(parseBrandView('promo'), 'PROMO');
  assert.equal(parseBrandView('PROMO'), 'PROMO');
  assert.equal(parseBrandView('vesla'), 'WESTLA');
  assert.equal(parseBrandView('wonderwud'), 'WONDERWOOD');
  assert.equal(parseBrandView('general'), 'GENERAL');
});

// ---------------------------------------------------------------------------
// 2. Promo stock state math & campaign window logic
// ---------------------------------------------------------------------------
test('Stock state math: total 0 -> Sold out, partial > 0 -> partial + exact OOS IDs, all > 0 -> in_stock', () => {
  const soldOut = promoProductStockState([
    { id: 'v1', promo_stock: 0 },
    { id: 'v2', promo_stock: null },
  ]);
  assert.equal(soldOut.totalStock, 0);
  assert.equal(soldOut.summary, 'out_of_stock');
  assert.equal(soldOut.soldOut, true);
  assert.deepEqual(soldOut.outOfStockVariantIds, ['v1', 'v2']);
  assert.equal(promoStockLabel(soldOut.totalStock), 'Sold out');

  const partial = promoProductStockState([
    { id: 'v1', promo_stock: 7 },
    { id: 'v2', promo_stock: 0 },
    { id: 'v3', promo_stock: 6 },
  ]);
  assert.equal(partial.totalStock, 13);
  assert.equal(partial.summary, 'partial');
  assert.equal(partial.soldOut, false);
  assert.equal(partial.lowStock, false);
  assert.deepEqual(partial.outOfStockVariantIds, ['v2']);
  assert.equal(promoStockLabel(partial.totalStock), '13 left');

  const low = promoProductStockState([
    { id: 'v1', promo_stock: 1 },
    { id: 'v2', promo_stock: 1 },
  ]);
  assert.equal(low.totalStock, 2);
  assert.equal(low.summary, 'in_stock');
  assert.equal(low.lowStock, true);
  assert.deepEqual(low.outOfStockVariantIds, []);
  assert.equal(promoStockLabel(low.totalStock), '2 left');

  const singleLow = promoProductStockState([{ id: 'v1', promo_stock: 1 }]);
  assert.equal(singleLow.lowStock, true);
  assert.equal(promoStockLabel(singleLow.totalStock), '1 left');
});

test('Campaign settings & date window enforcement', () => {
  const now = Date.parse('2026-05-05T12:00:00Z');
  const active: PromoSettings = normalizePromoSettings({
    enabled: true,
    title: 'Clearance Event',
    starts_at: '2026-05-05T00:00:00Z',
    ends_at: '2026-05-10T23:59:59Z',
    dealer_visible: true,
    show_dealer_promo_count: false,
    deduct_on: 'draft',
  });
  assert.equal(isPromoWindowOpen(active, now), true);
  assert.equal(isPromoLiveForStaff(active, now), true);
  assert.equal(isPromoLiveForDealers(active, now), true);

  const before = Date.parse('2026-05-04T23:59:59Z');
  assert.equal(isPromoLiveForStaff(active, before), false);
  assert.equal(isPromoLiveForDealers(active, before), false);

  const after = Date.parse('2026-05-11T00:00:01Z');
  assert.equal(isPromoLiveForStaff(active, after), false);

  const staffOnly: PromoSettings = { ...active, dealer_visible: false };
  assert.equal(isPromoLiveForStaff(staffOnly, now), true);
  assert.equal(isPromoLiveForDealers(staffOnly, now), false);

  const disabled: PromoSettings = { ...DEFAULT_PROMO_SETTINGS, enabled: false };
  assert.equal(isPromoLiveForStaff(disabled, now), false);
  assert.equal(isPromoLiveForDealers(disabled, now), false);
});

// ---------------------------------------------------------------------------
// 3. Dealer privacy & strict zero-price isolation
// ---------------------------------------------------------------------------
test('Dealer promo stock privacy: strips raw counts when show_dealer_promo_count is off', () => {
  const hidden = dealerPromoStockState(
    [
      { id: 'v1', promo_in_stock: true, promo_stock_visible: null },
      { id: 'v2', promo_in_stock: false, promo_stock_visible: null },
    ],
    false,
  );
  assert.equal(hidden.inStock, true);
  assert.equal(hidden.summary, 'partial');
  assert.deepEqual(hidden.outOfStockVariantIds, ['v2']);
  assert.equal('visibleTotal' in hidden, false);

  // Simulate a serialized NO_PRICE dealer promo card: zero price keys AND zero raw promo_stock integer
  const noPriceDealerCard = {
    id: 'p1',
    sku_code: 'VST-101',
    name: 'Harmony Chair',
    brand: 'WESTLA',
    isPromo: true,
    promoInStock: true,
    swatches: [{ name: 'Black', hex: '#111111' }],
    ref: 'D001-1234',
  };
  assertPriceFreePayload(noPriceDealerCard, 'dealer NO_PRICE promo card');
  assert.equal('promoStock' in noPriceDealerCard, false);
  assert.equal('promo_stock' in noPriceDealerCard, false);
  assert.equal('promoStockTotal' in noPriceDealerCard, false);

  // When Owner explicitly enables show_dealer_promo_count:
  const visible = dealerPromoStockState(
    [
      { id: 'v1', promo_in_stock: true, promo_stock_visible: 4 },
      { id: 'v2', promo_in_stock: true, promo_stock_visible: 3 },
    ],
    true,
  );
  assert.equal(visible.inStock, true);
  assert.equal(visible.visibleTotal, 7);
});

test('Zero-price isolation for price-free staff roles on Promotions payloads', () => {
  const guardSource = fs.readFileSync(path.resolve('src/lib/price-guard.ts'), 'utf8');
  assert.ok(guardSource.includes(PRICE_KEY.source), 'PRICE_KEY check must stay in sync with src/lib/price-guard.ts');

  const priceFreePromoShowcase = {
    id: 'p1',
    sku_code: 'VST-101',
    name: 'Harmony Chair',
    brand: 'WESTLA',
    isPromo: true,
    promoStockTotal: 13,
    variants: [
      { id: 'v1', variant_sku: 'VST-101-BLK', color_name: 'Black', promoStock: 7 },
      { id: 'v2', variant_sku: 'VST-101-GRY', color_name: 'Grey', promoStock: 6 },
    ],
  };
  assertPriceFreePayload(priceFreePromoShowcase, 'ops_staff promo showcase');

  const dealerPricedPromoCard = {
    id: 'p1',
    sku_code: 'VST-101',
    name: 'Harmony Chair',
    isPromo: true,
    promoInStock: true,
    price: { amount: 4200, label: 'MRP' as const, taxNote: 'GST included' },
  };
  assertPriceFreePayload(dealerPricedPromoCard, 'dealer MRP promo card', 'price');
});

test('Atomic DB concurrency error messages translate cleanly without leaking raw counts to dealers', () => {
  assert.equal(dbMessage({ code: 'P0001', message: 'PROMO_SOLD_OUT' }), 'This colour is sold out.');
  assert.equal(dbMessage({ code: 'P0001', message: 'PROMO_INSUFFICIENT_STOCK:2' }), 'Only 2 left in stock.');
  assert.equal(dbMessage({ code: 'P0001', message: 'PROMO_INSUFFICIENT_STOCK:0' }), 'This colour is sold out.');
  const dealerMsg = dbMessage({ code: 'P0001', message: 'PROMO_DEALER_EXCEEDS_STOCK:Harmony Chair' });
  assert.ok(dealerMsg.includes('Harmony Chair'));
  assert.ok(!/\d/.test(dealerMsg), 'Dealer stock-exceeded message must never leak internal integer counts');
});

// ---------------------------------------------------------------------------
// 4. Banner target routing (Staff & Dealer)
// ---------------------------------------------------------------------------
test('Home banner routing directs Promotions-linked slides to /catalogue?brand=promotions & /dealer/catalogue?brand=promotions', () => {
  assert.deepEqual(
    resolveBannerSlideHref({ linkTarget: 'promotions', audience: 'staff', promoOpen: true, promoTitle: 'Promotions' }),
    { href: '/catalogue?brand=promotions', label: 'Open Promotions catalogue' },
  );
  assert.deepEqual(
    resolveBannerSlideHref({ linkTarget: 'promotions', audience: 'dealer', promoOpen: true, promoTitle: 'Clearance' }),
    { href: '/dealer/catalogue?brand=promotions', label: 'Open Clearance catalogue' },
  );
  assert.equal(
    resolveBannerSlideHref({ linkTarget: 'promotions', audience: 'dealer', promoOpen: false }),
    undefined,
  );
  assert.deepEqual(
    resolveBannerSlideHref({ productSku: 'VST-101', productName: 'Harmony Chair', audience: 'staff', promoOpen: true }),
    { href: '/p/VST-101', label: 'View Harmony Chair' },
  );
  assert.deepEqual(
    resolveBannerSlideHref({ productSku: 'VST-101', productName: 'Harmony Chair', audience: 'dealer', promoOpen: true }),
    { href: '/dealer/p/VST-101', label: 'View Harmony Chair' },
  );
});

// ---------------------------------------------------------------------------
// 5. Bulk Excel/CSV importer parsing & matching
// ---------------------------------------------------------------------------
test('Bulk importer parses 3-column sheet and matches exact SKU, inline colour, fuzzy, ambiguous, and unmatched rows', () => {
  const matrix = [
    ['INDFURN PROMO AREA CLEARANCE'],
    ['Sl No', 'Product Name / SKU', 'Qty'],
    [1, 'VST-HAR-BLK', 7],
    [2, 'Harmony Chair Grey', 6],
    [3, 'Solo Stool', 4],
    [4, 'Harmony Chair', 3], // multi-colour with no colour -> must be AMBIGUOUS (never guessed!)
    [5, 'Harmny Chair Yellow', 2], // typo -> fuzzy
    [6, 'Totally Unknown Table 999', 5], // unmatched
    ['Total', '', 27], // footer -> ignored
  ];
  const parsed = parsePromoSheetMatrix(matrix);
  assert.equal(parsed.length, 6);

  const catalog: CatalogProductCandidate[] = [
    {
      id: 'p-har',
      sku_code: 'VST-HAR',
      name: 'Harmony Chair',
      brand: 'WESTLA',
      is_active: true,
      variants: [
        { id: 'v-blk', variant_sku: 'VST-HAR-BLK', color_name: 'Black', promo_stock: null, is_active: true },
        { id: 'v-gry', variant_sku: 'VST-HAR-GRY', color_name: 'Grey', promo_stock: null, is_active: true },
        { id: 'v-yel', variant_sku: 'VST-HAR-YEL', color_name: 'Yellow', promo_stock: null, is_active: true },
      ],
    },
    {
      id: 'p-solo',
      sku_code: 'WWD-SOL',
      name: 'Solo Stool',
      brand: 'WONDERWOOD',
      is_active: true,
      variants: [{ id: 'v-wal', variant_sku: 'WWD-SOL-WAL', color_name: 'Walnut', promo_stock: 1, is_active: true }],
    },
  ];

  const results = matchPromoImportRows(parsed, catalog);
  assert.equal(results[0].status, 'exact');
  assert.equal(results[0].status === 'exact' && results[0].variant.id, 'v-blk');

  assert.equal(results[1].status, 'exact');
  assert.equal(results[1].status === 'exact' && results[1].variant.id, 'v-gry');

  assert.equal(results[2].status, 'exact');
  assert.equal(results[2].status === 'exact' && results[2].variant.id, 'v-wal');

  assert.equal(results[3].status, 'ambiguous');
  assert.equal(results[4].status, 'fuzzy');
  assert.equal(results[5].status, 'unmatched');
});

// ---------------------------------------------------------------------------
// 6. SQL migration 068 guardrails & mirror parity audit
// ---------------------------------------------------------------------------
test('Migration 068 enforces row-level locking, dealer view privacy, and preserves brand_pool enum', () => {
  const sql068 = fs.readFileSync(path.resolve('supabase/migrations/068_promotions_catalogue_and_stock.sql'), 'utf8');
  const sql001 = fs.readFileSync(path.resolve('supabase/migrations/001_initial_schema.sql'), 'utf8');
  const sql002 = fs.readFileSync(path.resolve('supabase/migrations/002_rls_policies.sql'), 'utf8');

  // Required atomic primitives
  for (const needle of [
    'is_promo',
    'promo_display_floor',
    'promo_stock',
    'promo_stock_ledger',
    'for update',
    'reserve_promo_stock',
    'admin_set_promo_product',
    'admin_set_promo_settings',
    'admin_promo_ledger',
    'order_items_zzz_promo_stock',
    'orders_zzz_promo_cancel',
    'PROMO_SOLD_OUT',
    'PROMO_INSUFFICIENT_STOCK',
    'PROMO_DEALER_EXCEEDS_STOCK',
    'promo_in_stock',
    'promo_stock_visible',
  ]) {
    assert.ok(sql068.toLowerCase().includes(needle.toLowerCase()), `068 missing expected construct: ${needle}`);
  }

  // Brand enum MUST NOT be altered
  assert.equal(/alter\s+type\s+[^;]*brand/i.test(sql068), false, '068 must NOT alter the brand enum');

  // Mirror markers present in 001 & 002
  assert.ok(sql001.includes('-- >>> 068:schema'), '001_initial_schema.sql missing 068:schema mirror');
  assert.ok(sql002.includes('-- >>> 068:access'), '002_rls_policies.sql missing 068:access mirror');

  // Verify dealer_variants view block never projects raw v.promo_stock as promo_stock
  const dvMatch = sql068.match(/create or replace view public\.dealer_variants[\s\S]*?;/i);
  assert.ok(dvMatch, 'dealer_variants view missing in 068');
  assert.equal(/\bas\s+promo_stock\b/i.test(dvMatch[0]), false, 'dealer_variants must NOT expose raw promo_stock');
  assert.equal(/,\s*v\.promo_stock\s*,/i.test(dvMatch[0]), false, 'dealer_variants must NOT expose raw v.promo_stock');
  assert.ok(/\bpromo_in_stock\b/i.test(dvMatch[0]), 'dealer_variants must expose promo_in_stock');
  assert.ok(/\bpromo_stock_visible\b/i.test(dvMatch[0]), 'dealer_variants must expose gated promo_stock_visible');
});

console.log(`\n${passed} checks passed.\n`);
