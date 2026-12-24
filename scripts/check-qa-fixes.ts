/**
 * npx tsx scripts/check-qa-fixes.ts
 *
 * Pure checks for the QA audit fixes that live in app code (migration 054's SQL is checked by its own check row when pasted):
 * the temporary-password door, the credit note number rule (JS mirror of app.looks_like_amount), a discount without a type,
 * bulk colour-SKU collisions on an update, the compare screen's spec rows, the shortlist's visit scope, and the order of search
 * suggestions.
 * No database, no network, no dependency. Exits 1 on the first failed group.
 */
import { mayReplaceTemporaryPassword } from '../src/lib/auth/temporary-password';
import { creditNoteRefProblem, looksLikeAmount } from '../src/lib/ops/credit-note';
import { discountError } from '../src/lib/money';
import { addItemSchema, orderOpSchema } from '../src/lib/validation/order';
import { autoVariantSku, planProduct, type ExistingProduct, type SheetProduct } from '../src/lib/bulk-products';
import { shownSpecRows, specRows } from '../src/lib/specs';
import { rankHits } from '../src/lib/search-normalize';
import { readShortlist, scopeShortlistToVisit, SHORTLIST_OWNER_KEY, writeShortlist } from '../src/lib/shortlist-storage';

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) passed++;
  else {
    failed++;
    console.error(`FAIL  ${name}`, detail ?? '');
  }
}

/* 1. P0-3: /change-password replaces only a temporary password */
check('temporary password: flag on', mayReplaceTemporaryPassword({ mustChangePassword: true }));
check('temporary password: flag off', !mayReplaceTemporaryPassword({ mustChangePassword: false }));
check('temporary password: flag missing', !mayReplaceTemporaryPassword({}));
check('temporary password: no profile', !mayReplaceTemporaryPassword(null));

/* 2. P1-14: credit note numbers vs amounts (must match the 054 check row) */
for (const ok of ['CN-2026-001', 'QA-CN-001', 'CR/26-27/104', 'CN/2026-27/0142', 'CRN 88', 'INV-RS-2026-01']) {
  check(`credit note accepted: ${ok}`, !looksLikeAmount(ok) && creditNoteRefProblem(ok) === null, creditNoteRefProblem(ok));
}
for (const bad of ['Rupees 45000', 'rupee 500', '45000 Rs', '45000INR', '45000 INR', 'Rs. 45000', 'Rs45000', 'INR 45000', 'CN-45000/-', '45000/-', 'CN-45000.00', '45000.00', '45000.5', '45000/']) {
  check(`credit note refused: ${bad}`, looksLikeAmount(bad) || creditNoteRefProblem(bad) !== null);
}
check('credit note: empty', creditNoteRefProblem('  ') === 'Enter the credit note number.');
check('credit note: rupee sign refused', creditNoteRefProblem('₹45000') !== null);

/* 3. P1-6: a discount value needs its kind */
check('discountError: null type with a value', discountError(1000, null, 500) !== null);
check('discountError: null type, zero', discountError(1000, null, 0) === null);
check('discountError: percent ok', discountError(1000, 'PERCENT', 5) === null);
const uuid = '00000000-0000-4000-8000-000000000001';
check('addItemSchema refuses value without type', !addItemSchema.safeParse({ product_id: uuid, variant_id: uuid, qty: 1, discount_type: null, discount_value: 500 }).success);
check('addItemSchema keeps a plain add', addItemSchema.safeParse({ product_id: uuid, variant_id: uuid, qty: 1, discount_type: null, discount_value: 0 }).success);
check('update_item refuses value without type', !orderOpSchema.safeParse({ op: 'update_item', item_id: uuid, qty: 2, discount_type: null, discount_value: 10 }).success);
check('update_item with type passes', orderOpSchema.safeParse({ op: 'update_item', item_id: uuid, qty: 2, discount_type: 'PERCENT', discount_value: 10 }).success);
check('other ops untouched', orderOpSchema.safeParse({ op: 'quote' }).success);

/* 4. P1-18: two new colours on an UPDATE whose made-up SKUs collide */
check('autoVariantSku collides for the test names', autoVariantSku('TEST-1', 'Dark Walnut') === autoVariantSku('TEST-1', 'Dark-Walnut'));
const existing: ExistingProduct = {
  id: 'p1',
  sku_code: 'TEST-1',
  name: 'Test chair',
  brand: 'GENERAL',
  sub_brand: null,
  categories: ['Chairs'],
  tags: [],
  description: null,
  manufacturer_info: null,
  specs: {},
  pieces_per_set: 1,
  is_active: true,
  publish_status: 'PUBLISHED',
  mrp_price: 5000,
  dp_price: 3000,
  gst_rate: 18,
  variants: [{ id: 'v1', variant_sku: 'TEST-1-BLACK', color_name: 'Black', color_hex: null, price_delta: 0, images: ['a.webp'], is_hero: true, is_active: true }],
} as ExistingProduct;
const sheet: SheetProduct = {
  sku_code: 'TEST-1',
  row: 2,
  fields: {},
  variants: [
    { row: 2, color_name: 'Dark Walnut' },
    { row: 3, color_name: 'Dark-Walnut' },
  ],
};
const plan = planProduct(sheet, existing, 'full', new Map());
check('planUpdate reports the colour SKU collision', plan.item.kind === 'error' && /appears twice/.test(plan.item.error ?? ''), plan.item);
const single = planProduct({ ...sheet, variants: [{ row: 2, color_name: 'Dark Walnut' }] }, existing, 'full', new Map());
check('planUpdate still adds one new colour', single.item.kind === 'update', single.item);

/* 5. P1-11: compare rows = what the product page shows */
const pending = { availability: 'Ready stock' };
const pendingRows = shownSpecRows(pending).rows.map((r) => r.key);
check('spec-less product shows only availability', pendingRows.length === 1 && pendingRows[0] === 'availability', pendingRows);
check('spec-less product prints no default warranty / manufacturer', !pendingRows.includes('warranty') && !pendingRows.includes('manufacturer'));
check('raw specRows would have printed the defaults (the old bug)', specRows(pending).some((r) => r.key === 'warranty'));
const detailed = shownSpecRows({ availability: 'Ready stock', dimensions: '60 x 60 x 90 cm' });
check('detailed product keeps its full table', detailed.detailed && detailed.rows.some((r) => r.key === 'dimensions'));

/* 6. P1-8: the shortlist belongs to one visit (sessionStorage stand-in) */
const store = new Map<string, string>();
const fakeWindow = {
  sessionStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  },
  dispatchEvent: () => true,
};
(globalThis as unknown as { window: unknown }).window = fakeWindow;
(globalThis as unknown as { Event: unknown }).Event ??= class {
  constructor(public type: string) {}
};
const item = { id: 'p1', sku_code: 'TEST-1', name: 'Test chair', brand: 'GENERAL' as const, heroUrl: null };
writeShortlist([item]);
check('no visit: picks stay', !scopeShortlistToVisit(null) && readShortlist().length === 1);
check('first visit adopts picks made before it', !scopeShortlistToVisit('visit-a') && readShortlist().length === 1 && store.get(SHORTLIST_OWNER_KEY) === 'visit-a');
check('same visit again: nothing changes', !scopeShortlistToVisit('visit-a') && readShortlist().length === 1);
check('another visit clears the list', scopeShortlistToVisit('visit-b') && readShortlist().length === 0 && store.get(SHORTLIST_OWNER_KEY) === 'visit-b');

/* 7. Search suggestions: exact code, then available before out of stock, then name starts with it, else newest first as read */
const hit = (id: string, name: string, availability: string | null = 'Ready stock') => ({ id, sku_code: `GN-${id}`, name, availability });
const order = (term: string, matches: { product_id: string; variant_sku: string }[] = []) =>
  rankHits([hit('1', 'New Alexa side', 'Out of stock'), hit('2', 'Grand Alexa'), hit('3', 'Alexa lounge', 'Out of stock'), hit('4', 'Alexa'), hit('5', 'Old Alexa', null)], term, matches)
    .map((h) => h.id)
    .join('');
check('search order: available first, then name, then newest', order('alexa') === '42531', order('alexa'));
check('search order: an exact product code comes first', order('gn-1').startsWith('1'), order('gn-1'));
check('search order: an exact colour code comes first', order('gn-5-blk', [{ product_id: '5', variant_sku: 'GN-5-BLK' }]).startsWith('5'));

console.log(`${passed} checks passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
