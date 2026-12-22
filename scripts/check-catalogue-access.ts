/**
 * npx tsx scripts/check-catalogue-access.ts
 *
 * Pure checks for src/lib/dealer/catalogue-access.ts.
 * Includes every literal predicate case from migration 055 §2.3 so TypeScript and Postgres stay in step,
 * plus edge cases for INCLUDE, colour-only hiding, no-colour products, locked limits, counts, tags,
 * payload round-trips and Zod validation. No database, no network, no dependency. Exits 1 on failure.
 */
import {
  accessChips,
  accessFromRecord,
  accessSummary,
  accessTag,
  catalogueAccessInput,
  cataloguePriceOk,
  countByBrand,
  countByCategory,
  isDefaultAccess,
  priceVisible,
  productInScope,
  sameAccess,
  toRpcPayload,
  variantInScope,
  visibleSet,
  type AccessDraft,
  type CatalogueIndex,
  type IndexProduct,
  type IndexVariant,
} from '../src/lib/dealer/catalogue-access';

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed++;
  else {
    failed++;
    console.error(`FAIL  ${name}`, detail ?? '');
  }
}

const P1 = '00000000-0000-0000-0000-000000000001';
const P2 = '00000000-0000-0000-0000-000000000002';
const P3 = '00000000-0000-0000-0000-000000000003';
const P4 = '00000000-0000-0000-0000-000000000004';
const V1 = '00000000-0000-0000-0000-000000000011';
const V2 = '00000000-0000-0000-0000-000000000012';
const V3 = '00000000-0000-0000-0000-000000000013';
const V4 = '00000000-0000-0000-0000-000000000014';
const V5 = '00000000-0000-0000-0000-000000000015';

const FULL = { mrp: true, dp: true };
const MRP_ONLY = { mrp: true, dp: false };
const NO_PRICE = { mrp: false, dp: false };

const baseDraft = (over: Partial<AccessDraft> = {}): AccessDraft => ({
  brands: ['WESTLA', 'WONDERWOOD', 'GENERAL'],
  categories: null,
  mode: 'EXCLUDE',
  hidden_product_ids: [],
  allowed_product_ids: [],
  hidden_variant_ids: [],
  price: null,
  ...over,
});

const mkProduct = (over: Partial<IndexProduct> & Pick<IndexProduct, 'id'>): IndexProduct => ({
  sku_code: 'SKU',
  name: 'Model',
  brand: 'WESTLA',
  categories: ['Sofa'],
  heroUrl: null,
  mrp_price: 20000,
  dp_price: 15000,
  variants: [],
  ...over,
});

const mkVariant = (over: Partial<IndexVariant> & Pick<IndexVariant, 'id'>): IndexVariant => ({
  variant_sku: 'SKU-C',
  color_name: 'Walnut',
  price_delta: 0,
  ...over,
});

/* 1. Exact migration 055 §2.3 check-row cases */
check(
  'SQL defaults_allow_expect_true',
  productInScope(mkProduct({ id: P1, categories: ['Sofa'], mrp_price: 20000, dp_price: 15000 }), baseDraft(), FULL) === true,
);

// each_rule_refuses_expect_false (all 7 refusals must be false)
check(
  'SQL refuse 1: category mismatch',
  productInScope(mkProduct({ id: P1, categories: ['Sofa'], mrp_price: 20000, dp_price: 15000 }), baseDraft({ categories: ['Bed'] }), FULL) === false,
);
check(
  'SQL refuse 2: INCLUDE with empty list',
  productInScope(mkProduct({ id: P1, categories: ['Sofa'], mrp_price: 20000, dp_price: 15000 }), baseDraft({ mode: 'INCLUDE', allowed_product_ids: [] }), FULL) === false,
);
check(
  'SQL refuse 3: product in hidden list',
  productInScope(mkProduct({ id: P1, categories: ['Sofa'], mrp_price: 20000, dp_price: 15000 }), baseDraft({ mode: 'EXCLUDE', hidden_product_ids: [P1] }), FULL) === false,
);
check(
  'SQL refuse 4: MRP 30000 > max 25000',
  productInScope(mkProduct({ id: P1, categories: ['Sofa'], mrp_price: 30000, dp_price: 15000 }), baseDraft({ price: { basis: 'MRP', min: null, max: 25000 } }), FULL) === false,
);
check(
  'SQL refuse 5: DP basis 15000 < min 16000',
  productInScope(mkProduct({ id: P1, categories: ['Sofa'], mrp_price: 20000, dp_price: 15000 }), baseDraft({ price: { basis: 'DP', min: 16000, max: null } }), FULL) === false,
);
check(
  'SQL refuse 6: colour in hidden list',
  variantInScope(mkVariant({ id: V1, price_delta: 0 }), mkProduct({ id: P1, mrp_price: 20000, dp_price: 15000 }), baseDraft({ hidden_variant_ids: [V1] }), FULL) === false,
);
check(
  'SQL refuse 7: colour +6000 delta over max 25000 on MRP 20000',
  variantInScope(mkVariant({ id: V1, price_delta: 6000 }), mkProduct({ id: P1, mrp_price: 20000, dp_price: 15000 }), baseDraft({ price: { basis: 'MRP', min: null, max: 25000 } }), FULL) === false,
);

// rules_allow_expect_true (all 4 allowances must be true)
check(
  'SQL allow 1: category overlap',
  productInScope(mkProduct({ id: P1, categories: ['Chair', 'Table'], mrp_price: 20000, dp_price: 15000 }), baseDraft({ categories: ['Sofa', 'Chair'] }), FULL) === true,
);
check(
  'SQL allow 2: INCLUDE with id listed',
  productInScope(mkProduct({ id: P1, categories: ['Sofa'], mrp_price: 20000, dp_price: 15000 }), baseDraft({ mode: 'INCLUDE', allowed_product_ids: [P1] }), FULL) === true,
);
check(
  'SQL allow 3: DP basis 15000 <= max 25000 while MRP is 30000',
  productInScope(mkProduct({ id: P1, categories: ['Sofa'], mrp_price: 30000, dp_price: 15000 }), baseDraft({ price: { basis: 'DP', min: null, max: 25000 } }), FULL) === true,
);
check(
  'SQL allow 4: colour delta -1000 inside range 16000..25000',
  variantInScope(mkVariant({ id: V1, price_delta: -1000 }), mkProduct({ id: P1, mrp_price: 20000, dp_price: 15000 }), baseDraft({ price: { basis: 'MRP', min: 16000, max: 25000 } }), FULL) === true,
);

/* 2. Price edge cases & numeric precision */
check('cataloguePriceOk: no bounds allows null price', cataloguePriceOk(null, null, null) === true);
check('cataloguePriceOk: bound rejects null price', cataloguePriceOk(null, null, 25000) === false);
check('cataloguePriceOk: inclusive exact min/max', cataloguePriceOk(25000, 25000, 25000) === true);
check(
  'variantInScope: float addition rounded to paise matches boundary',
  variantInScope(mkVariant({ id: V1, price_delta: 0.2 }), mkProduct({ id: P1, mrp_price: 20000.1 }), baseDraft({ price: { basis: 'MRP', min: null, max: 20000.3 } }), FULL) === true,
);

/* 3. Defaults equal today + no-colour stays + all-colours-hidden hides product */
const catalog: CatalogueIndex = {
  can: FULL,
  products: [
    mkProduct({
      id: P1,
      sku_code: 'W-1',
      name: 'Vesla Sofa',
      brand: 'WESTLA',
      categories: ['Sofa'],
      mrp_price: 20000,
      dp_price: 15000,
      variants: [mkVariant({ id: V1, color_name: 'Oak', price_delta: 0 }), mkVariant({ id: V2, color_name: 'Teak', price_delta: 6000 })],
    }),
    mkProduct({
      id: P2,
      sku_code: 'W-2',
      name: 'Vesla Chair (no colours)',
      brand: 'WESTLA',
      categories: ['Chair'],
      mrp_price: 12000,
      dp_price: 9000,
      variants: [],
    }),
    mkProduct({
      id: P3,
      sku_code: 'WW-1',
      name: 'Wonderwud Bed',
      brand: 'WONDERWOOD',
      categories: ['Bed'],
      mrp_price: 40000,
      dp_price: 30000,
      variants: [mkVariant({ id: V3, color_name: 'Walnut', price_delta: 0 }), mkVariant({ id: V4, color_name: 'Ash', price_delta: 1000 })],
    }),
    mkProduct({
      id: P4,
      sku_code: 'G-1',
      name: 'General Table',
      brand: 'GENERAL',
      categories: ['Table', 'Chair'],
      mrp_price: 18000,
      dp_price: 14000,
      variants: [mkVariant({ id: V5, color_name: 'Black', price_delta: 0 })],
    }),
  ],
};

const defVis = visibleSet(catalog, baseDraft());
check('defaults show all 4 products and 5 variants', defVis.products.size === 4 && defVis.variants.size === 5);

const noColorOnly = visibleSet(catalog, baseDraft({ brands: ['WESTLA'], mode: 'INCLUDE', allowed_product_ids: [P2] }));
check('no-colour product stays visible', noColorOnly.products.has(P2) && noColorOnly.products.size === 1 && noColorOnly.variants.size === 0);

const oneColourHidden = visibleSet(catalog, baseDraft({ hidden_variant_ids: [V1] }));
check('hiding one colour keeps product with remaining colour', oneColourHidden.products.has(P1) && !oneColourHidden.variants.has(V1) && oneColourHidden.variants.has(V2));

const allColoursHidden = visibleSet(catalog, baseDraft({ hidden_variant_ids: [V1, V2] }));
check('hiding all active colours hides the product', !allColoursHidden.products.has(P1) && allColoursHidden.products.size === 3);

const priceKillsAllColours = visibleSet(
  {
    can: FULL,
    products: [mkProduct({ id: P1, mrp_price: 20000, variants: [mkVariant({ id: V1, price_delta: 6000 })] })],
  },
  baseDraft({ price: { basis: 'MRP', min: null, max: 25000 } }),
);
check('base inside limit but every colour over limit hides product', priceKillsAllColours.products.size === 0 && priceKillsAllColours.variants.size === 0);

/* 4. INCLUDE bounded by brand, category, and price */
const includeBounded = visibleSet(
  catalog,
  baseDraft({
    brands: ['WESTLA'],
    categories: ['Sofa'],
    mode: 'INCLUDE',
    allowed_product_ids: [P1, P2, P3, P4],
    price: { basis: 'MRP', min: null, max: 25000 },
  }),
);
check('INCLUDE stays bounded by brand, category and price', includeBounded.products.size === 1 && includeBounded.products.has(P1) && includeBounded.variants.size === 1 && includeBounded.variants.has(V1));

const hiddenStillEmptyWhenBrandUnchecked = visibleSet(catalog, baseDraft({ brands: ['GENERAL'], mode: 'INCLUDE', allowed_product_ids: [P1] }));
check('INCLUDE id outside selected brands stays hidden', hiddenStillEmptyWhenBrandUnchecked.products.size === 0);

/* 5. Locked and unreadable price limits are ignored (no oracle) */
check('priceVisible hides locked limit', priceVisible({ locked: true }, FULL) === null);
check('priceVisible hides DP limit when !can.dp', priceVisible({ basis: 'DP', min: null, max: 16000 }, MRP_ONLY) === null);
check('priceVisible hides MRP limit when !can.mrp', priceVisible({ basis: 'MRP', min: null, max: 25000 }, NO_PRICE) === null);
check('priceVisible shows MRP limit when can.mrp', priceVisible({ basis: 'MRP', min: null, max: 25000 }, MRP_ONLY) !== null);
check('priceVisible shows DP limit when can.dp', priceVisible({ basis: 'DP', min: null, max: 16000 }, FULL) !== null);

const noPriceIndex: CatalogueIndex = {
  can: NO_PRICE,
  products: catalog.products.map((p) => ({
    id: p.id,
    sku_code: p.sku_code,
    name: p.name,
    brand: p.brand,
    categories: p.categories,
    heroUrl: p.heroUrl,
    variants: p.variants.map((v) => ({ id: v.id, variant_sku: v.variant_sku, color_name: v.color_name })),
  })),
};
check('locked limit ignored in visibleSet', visibleSet(noPriceIndex, baseDraft({ price: { locked: true } })).products.size === 4);
check('DP limit ignored for MRP-only caller', visibleSet({ ...catalog, can: MRP_ONLY }, baseDraft({ price: { basis: 'DP', min: null, max: 100 } })).products.size === 4);

/* 6. Live counts */
const bCounts = countByBrand(catalog, baseDraft({ brands: ['WESTLA'], price: { basis: 'MRP', min: null, max: 25000 } }));
check('countByBrand counts each brand against non-brand filters', bCounts.WESTLA === 2 && bCounts.WONDERWOOD === 0 && bCounts.GENERAL === 1, bCounts);

const cCounts = countByCategory(catalog, baseDraft({ brands: ['WESTLA', 'GENERAL'], categories: ['Sofa'] }));
check(
  'countByCategory scoped to selected brands and ignores current category filter',
  cCounts.length === 3 &&
    cCounts.find((c) => c.category === 'Chair')?.count === 2 &&
    cCounts.find((c) => c.category === 'Sofa')?.count === 1 &&
    cCounts.find((c) => c.category === 'Table')?.count === 1 &&
    !cCounts.some((c) => c.category === 'Bed'),
  cCounts,
);

/* 7. accessFromRecord, isDefaultAccess, sameAccess, chips, summary, tag */
const legacy = accessFromRecord({ allowed_brands: ['GENERAL', 'WESTLA'] });
check('missing catalogue_access falls back to defaults with ordered brands', isDefaultAccess(legacy) && legacy.brands.join(',') === 'WESTLA,GENERAL');
check('locked price is not default', isDefaultAccess(baseDraft({ price: { locked: true } })) === false);
check('sameAccess is order-independent', sameAccess(baseDraft({ brands: ['GENERAL', 'WESTLA'], hidden_product_ids: [P2, P1] }), baseDraft({ brands: ['WESTLA', 'GENERAL'], hidden_product_ids: [P1, P2] })) === true);
check('sameAccess catches price change', sameAccess(baseDraft({ price: { basis: 'MRP', min: null, max: 25000 } }), baseDraft({ price: { basis: 'MRP', min: null, max: 30000 } })) === false);
check('sameAccess treats two locked limits as equal', sameAccess(baseDraft({ price: { locked: true } }), baseDraft({ price: { locked: true } })) === true);

const rich = baseDraft({ brands: ['WESTLA'], categories: ['Sofa', 'Chair'], price: { basis: 'MRP', min: null, max: 25000 }, hidden_product_ids: [P1, P2], hidden_variant_ids: [V1, V2, V3] });
check('accessChips format', accessChips(rich).join(' | ') === 'VESLA | 2 categories | ≤ ₹25,000 MRP | 2 hidden | 3 colours hidden', accessChips(rich));
check('accessSummary default', accessSummary(baseDraft({ brands: ['WESTLA', 'GENERAL'] })) === 'All products · VESLA, General', accessSummary(baseDraft({ brands: ['WESTLA', 'GENERAL'] })));
check('accessSummary custom', accessSummary(rich) === 'VESLA · 2 categories · ≤ ₹25,000 MRP · 2 hidden · 3 colours hidden', accessSummary(rich));
check('accessTag default is null', accessTag({ catalogue_access: undefined }) === null && accessTag({ catalogue_access: { categories: null, mode: 'EXCLUDE', hidden_product_ids: [], allowed_product_ids: [], hidden_variant_ids: [], price: null, updated_at: null } }) === null);
check('accessTag max MRP', accessTag({ catalogue_access: { categories: null, mode: 'EXCLUDE', hidden_product_ids: [], allowed_product_ids: [], hidden_variant_ids: [], price: { basis: 'MRP', min: null, max: 25000 }, updated_at: null } }) === 'Custom · ≤ ₹25k');
check('accessTag lakh', accessTag({ catalogue_access: { categories: null, mode: 'EXCLUDE', hidden_product_ids: [], allowed_product_ids: [], hidden_variant_ids: [], price: { basis: 'DP', min: null, max: 150000 }, updated_at: null } }) === 'Custom · ≤ ₹1.5L');
check('accessTag non-price rule', accessTag({ catalogue_access: { categories: ['Sofa'], mode: 'EXCLUDE', hidden_product_ids: [], allowed_product_ids: [], hidden_variant_ids: [], price: null, updated_at: null } }) === 'Custom filter');
check('accessTag locked price', accessTag({ catalogue_access: { categories: null, mode: 'EXCLUDE', hidden_product_ids: [], allowed_product_ids: [], hidden_variant_ids: [], price: { locked: true }, updated_at: null } }) === 'Custom filter');

/* 8. Payload round-trip and Zod validation */
const storedLocked = baseDraft({ price: { locked: true } });
const pLocked = toRpcPayload(storedLocked, storedLocked);
check('toRpcPayload omits locked price', !('price' in pLocked) && catalogueAccessInput.safeParse(pLocked).success);

const storedPriced = baseDraft({ price: { basis: 'MRP', min: null, max: 25000 } });
const pUnchanged = toRpcPayload({ ...storedPriced, hidden_product_ids: [P1, P1] }, storedPriced);
check('toRpcPayload omits unchanged price and dedupes ids', !('price' in pUnchanged) && pUnchanged.hidden_product_ids.length === 1 && catalogueAccessInput.safeParse(pUnchanged).success);

const pCleared = toRpcPayload({ ...storedPriced, price: null }, storedPriced);
check('toRpcPayload sends null to clear stored price', 'price' in pCleared && pCleared.price === null && catalogueAccessInput.safeParse(pCleared).success);

const pChanged = toRpcPayload({ ...storedPriced, price: { basis: 'DP', min: 5000, max: 20000 } }, storedPriced);
check('toRpcPayload sends changed price', pChanged.price?.basis === 'DP' && pChanged.price.min === 5000 && pChanged.price.max === 20000 && catalogueAccessInput.safeParse(pChanged).success);

const pDefaultNoStored = toRpcPayload(baseDraft());
check('toRpcPayload omits null price when no stored record', !('price' in pDefaultNoStored) && catalogueAccessInput.safeParse(pDefaultNoStored).success);

check('Zod rejects empty brands', !catalogueAccessInput.safeParse({ ...pDefaultNoStored, brands: [] }).success);
check('Zod rejects empty categories array', !catalogueAccessInput.safeParse({ ...pDefaultNoStored, categories: [] }).success);
check('Zod rejects min > max', !catalogueAccessInput.safeParse({ ...pDefaultNoStored, price: { basis: 'MRP', min: 20000, max: 10000 } }).success);
check('Zod rejects both bounds null', !catalogueAccessInput.safeParse({ ...pDefaultNoStored, price: { basis: 'MRP', min: null, max: null } }).success);
check('Zod rejects 3 decimal places', !catalogueAccessInput.safeParse({ ...pDefaultNoStored, price: { basis: 'MRP', min: null, max: 100.123 } }).success);
check('Zod rejects locked object in write payload', !catalogueAccessInput.safeParse({ ...pDefaultNoStored, price: { locked: true } }).success);
check('Zod rejects extra key', !catalogueAccessInput.safeParse({ ...pDefaultNoStored, extra: 1 }).success);
check('Zod rejects non-UUID id', !catalogueAccessInput.safeParse({ ...pDefaultNoStored, hidden_product_ids: ['not-a-uuid'] }).success);

console.log(`catalogue-access checks: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
