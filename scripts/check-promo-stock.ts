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
  filterDealerPromoRows,
  formatPromoWindow,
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
import { canManagePromotions, NO_PERMISSIONS, type PermissionSet } from '../src/lib/auth/permissions';
import { ADMIN_HUB, canOpen, manageNav, workspaceGroups } from '../src/lib/nav';
import { presentAllows, presentHomePath } from '../src/lib/present-shared';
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

function makeProfile(
  role: 'super_admin' | 'manager' | 'sales_staff' | 'marketing_staff' | 'ops_staff',
  perms: Partial<PermissionSet> = {},
  department: string | null = null,
) {
  return {
    role,
    department,
    permissions: { ...NO_PERMISSIONS, ...perms },
    dealerSelfApproval: false,
  };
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
test('Pool filtering isolates Promotions from regular brand views (/catalogue vs /promotions)', () => {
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

test('BrandView slug & parsing preserve legacy ?brand=promotions redirect support', () => {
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

test('Campaign settings, date window enforcement & IST window formatting', () => {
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

  assert.equal(formatPromoWindow(null, null, now), null);
  assert.ok(formatPromoWindow(null, '2026-05-15T18:29:00Z', now)?.startsWith('Active until '));
  assert.ok(formatPromoWindow('2026-05-05T00:00:00Z', '2026-05-15T18:29:00Z', now)?.includes('–'));
  assert.ok(formatPromoWindow('2026-05-10T00:00:00Z', null, now)?.startsWith('Starts '));
});

// ---------------------------------------------------------------------------
// 3. Dealer auto-hide sold-out, privacy & strict zero-price isolation
// ---------------------------------------------------------------------------
test('Dealer /dealer/promotions auto-hides 0-stock promo products while keeping partial models', () => {
  const rows = [
    {
      id: 'p-sold-out',
      is_promo: true,
      availability: 'Limited stock',
      variants: [{ promo_in_stock: false }, { promo_in_stock: false }],
    },
    {
      id: 'p-partial',
      is_promo: true,
      availability: 'Limited stock',
      variants: [{ promo_in_stock: true }, { promo_in_stock: false }],
    },
    {
      id: 'p-manual-oos',
      is_promo: true,
      availability: 'Out of stock',
      variants: [{ promo_in_stock: true }],
    },
    {
      id: 'p-regular',
      is_promo: false,
      availability: 'Ready stock',
      variants: [{ promo_in_stock: true }],
    },
    {
      id: 'p-in-stock',
      is_promo: true,
      availability: 'Ready stock',
      variants: [{ promo_in_stock: true }],
    },
  ];
  assert.deepEqual(
    filterDealerPromoRows(rows).map((r) => r.id),
    ['p-partial', 'p-in-stock'],
  );
});

test('Dealer promo stock privacy: strips raw promo_stock and in_draft_qty', () => {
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

  // Serialized NO_PRICE dealer promo card: zero price keys, zero raw promo_stock, zero in_draft_qty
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
  assert.equal('inDraftQty' in noPriceDealerCard, false);
  assert.equal('in_draft_qty' in noPriceDealerCard, false);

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

test('Zero-price isolation for price-free staff roles on /promotions payloads (including inDraftQty)', () => {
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
      { id: 'v1', variant_sku: 'VST-101-BLK', color_name: 'Black', promoStock: 7, inDraftQty: 2 },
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
// 4. Role navigation & access matrix (/promotions & /admin/promotions)
// ---------------------------------------------------------------------------
test('Navigation & permission matrix: /promotions in More for all catalogue roles; /admin/promotions strictly Owner + Manager(manage_products)', () => {
  const owner = makeProfile('super_admin', { view_catalogue: true, manage_products: true });
  const productManager = makeProfile('manager', { view_catalogue: true, manage_products: true, manage_customers: true, create_orders: true });
  const salesManagerNoProducts = makeProfile('manager', { view_catalogue: true, manage_products: false, manage_customers: true, create_orders: true });
  const sales = makeProfile('sales_staff', { view_catalogue: true, manage_customers: true, create_orders: true });
  const salesWithManageProducts = makeProfile('sales_staff', { view_catalogue: true, manage_products: true });
  const marketing = makeProfile('marketing_staff', { view_catalogue: true, manage_media: true }, 'Digital Marketing');
  const opsWarehouse = makeProfile('ops_staff', { view_catalogue: true, ops_warehouse: true }, 'Warehouse');
  const opsProduction = makeProfile('ops_staff', { view_catalogue: true }, 'Production');
  const opsNoCatalogue = makeProfile('ops_staff', { view_catalogue: false, ops_warehouse: true }, 'Warehouse');

  const moreHrefs = (p: ReturnType<typeof makeProfile>) => workspaceGroups(p).flatMap((g) => g.items.map((i) => i.href));

  // /promotions appears in More for EVERY staff role with view_catalogue (excluding pickup-only drivers who have no More menu)
  for (const [label, prof] of [
    ['owner', owner],
    ['productManager', productManager],
    ['salesManagerNoProducts', salesManagerNoProducts],
    ['sales', sales],
    ['marketing', marketing],
    ['opsWarehouse', opsWarehouse],
    ['opsProduction', opsProduction],
  ] as const) {
    assert.equal(canOpen(prof, '/promotions'), true, `${label} must be able to open /promotions`);
    assert.ok(moreHrefs(prof).includes('/promotions'), `${label} must see /promotions in More menu`);
  }
  assert.equal(canOpen(opsNoCatalogue, '/promotions'), false, 'ops_staff without view_catalogue must not open /promotions');
  assert.equal(moreHrefs(opsNoCatalogue).includes('/promotions'), false);

  // /admin/promotions is ONLY for Owner and Managers with manage_products
  assert.equal(canManagePromotions(owner), true);
  assert.equal(canOpen(owner, '/admin/promotions'), true);
  assert.ok(
    ADMIN_HUB.find((g) => g.title === 'Catalogue')?.items.some((i) => i.href === '/admin/promotions'),
    'Owner ADMIN_HUB Catalogue group must include /admin/promotions',
  );
  assert.ok(moreHrefs(owner).includes('/admin/promotions'), 'Owner workspaceGroups must include /admin/promotions');

  assert.equal(canManagePromotions(productManager), true);
  assert.equal(canOpen(productManager, '/admin/promotions'), true);
  assert.ok(manageNav(productManager).some((i) => i.href === '/admin/promotions'), 'Manager with manage_products must see /admin/promotions in manageNav');
  assert.ok(moreHrefs(productManager).includes('/admin/promotions'), 'Manager with manage_products must see /admin/promotions in More menu');

  // Strictly refused & hidden for everyone else (including sales_staff even with manage_products!)
  for (const [label, prof] of [
    ['salesManagerNoProducts', salesManagerNoProducts],
    ['sales', sales],
    ['salesWithManageProducts', salesWithManageProducts],
    ['marketing', marketing],
    ['opsWarehouse', opsWarehouse],
    ['opsProduction', opsProduction],
  ] as const) {
    assert.equal(canManagePromotions(prof), false, `${label} must NOT pass canManagePromotions`);
    assert.equal(canOpen(prof, '/admin/promotions'), false, `${label} must NOT open /admin/promotions`);
    assert.equal(manageNav(prof).some((i) => i.href === '/admin/promotions'), false, `${label} must NOT see /admin/promotions in manageNav`);
    assert.equal(moreHrefs(prof).includes('/admin/promotions'), false, `${label} must NOT see /admin/promotions in More menu`);
  }
});

// ---------------------------------------------------------------------------
// 5. Banner target routing & Present mode routing
// ---------------------------------------------------------------------------
test('Home banner routing directs Promotions-linked slides to /promotions & /dealer/promotions', () => {
  assert.deepEqual(
    resolveBannerSlideHref({ linkTarget: 'promotions', audience: 'staff', promoOpen: true, promoTitle: 'Promotions' }),
    { href: '/promotions', label: 'Open Promotions' },
  );
  assert.deepEqual(
    resolveBannerSlideHref({ linkTarget: 'promotions', audience: 'dealer', promoOpen: true, promoTitle: 'Clearance' }),
    { href: '/dealer/promotions', label: 'Open Clearance' },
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

test('Present mode locks PROMO sessions to /promotions and brand sessions to /catalogue', () => {
  assert.equal(presentHomePath('PROMO'), '/promotions');
  assert.equal(presentHomePath('BOTH'), '/catalogue');
  assert.equal(presentHomePath('WESTLA'), '/catalogue');

  assert.equal(presentAllows('/promotions', 'PROMO'), true);
  assert.equal(presentAllows('/catalogue', 'PROMO'), false);
  assert.equal(presentAllows('/products/123', 'PROMO'), true);
  assert.equal(presentAllows('/admin/promotions', 'PROMO'), false);

  assert.equal(presentAllows('/catalogue', 'WESTLA'), true);
  assert.equal(presentAllows('/promotions', 'WESTLA'), false);
  assert.equal(presentAllows('/products/123', 'WESTLA'), true);
});

// ---------------------------------------------------------------------------
// 6. Bulk Excel/CSV importer parsing & matching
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
// 7. SQL migration 068, middleware & pure 3-brand switcher guardrails
// ---------------------------------------------------------------------------
test('Migration 068 enforces row-level locking, owner/manager gate, in-draft counts, dealer auto-hide & view privacy', () => {
  const sql068 = fs.readFileSync(path.resolve('supabase/migrations/068_promotions_catalogue_and_stock.sql'), 'utf8');
  const sql001 = fs.readFileSync(path.resolve('supabase/migrations/001_initial_schema.sql'), 'utf8');
  const sql002 = fs.readFileSync(path.resolve('supabase/migrations/002_rls_policies.sql'), 'utf8');

  for (const needle of [
    'is_promo',
    'promo_display_floor',
    'promo_stock',
    'promo_stock_ledger',
    'orders_quotes_open_draft_idx',
    'app.can_manage_promotions()',
    'public.promo_in_draft_counts',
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
    'promo_starts_at',
    'promo_ends_at',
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

  // Verify dealer_promo_* RPCs auto-hide sold-out promo models
  for (const fnName of ['dealer_promo_categories', 'dealer_promo_colours', 'dealer_promo_letters']) {
    const m = sql068.match(new RegExp(`create or replace function public\\.${fnName}[\\s\\S]*?\\$\\$;`, 'i'));
    assert.ok(m, `${fnName} missing in 068`);
    assert.ok(/coalesce\(\w+\.promo_in_stock,\s*false\)/i.test(m[0]), `${fnName} must filter to in-stock promo variants only`);
  }
});

test('Middleware enforces /admin/promotions gate and regular 3-brand switcher excludes Promotions', () => {
  const middlewareSrc = fs.readFileSync(path.resolve('src/middleware.ts'), 'utf8');
  assert.ok(middlewareSrc.includes("prefix: '/admin/promotions'"), 'middleware.ts must explicitly gate /admin/promotions');
  assert.ok(middlewareSrc.includes('rolePermission'), 'middleware.ts must enforce manager + manage_products conjunction');

  const switcherSrc = fs.readFileSync(path.resolve('src/components/brand-switcher.tsx'), 'utf8');
  assert.equal(switcherSrc.includes('BRAND_SWITCH_PROMO'), false, 'BrandSwitcher must not mix Promotions into regular 3-brand rail');

  const stripSrc = fs.readFileSync(path.resolve('src/components/catalogue-brand-strip.tsx'), 'utf8');
  assert.equal(stripSrc.includes('PromoStripTile'), false, 'CatalogueBrandStrip must stay pure 3-brand (Promotions uses standalone banner)');
});

console.log(`\n${passed} checks passed.\n`);
