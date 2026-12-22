// Pure checks for the loose-piece charge (058): npx tsx scripts/check-loose-pieces.ts (no database).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { cartonLabel, cartonSplit } from '../src/lib/carton';
import { lineFigures, loosePiece, orderTotals, parseLoosePct } from '../src/lib/money';
import { buildEnquiryText } from '../src/lib/dealer/enquiry-text';

let checks = 0;
const eq = (actual: unknown, expected: unknown, what: string) => {
  assert.deepEqual(actual, expected, what);
  checks++;
};

/** One dealer-price (or MRP) line at 18% GST, the way loadOrder totals it. */
function quote(o: { base: number; qty: number; packQty: number | null; discount?: number; mrp?: boolean }) {
  const fig = lineFigures({ base: o.base, qty: o.qty, discountType: o.discount ? 'PERCENT' : null, discountValue: o.discount ?? 0, gstRate: 18, gstInclusive: o.mrp });
  const loose = loosePiece({ base: o.base, qty: o.qty, packQty: o.mrp ? null : o.packQty, pct: 5 });
  const totals = orderTotals([{ base: o.base, qty: o.qty, netUnit: fig.netUnit, gstRate: 18, looseSurcharge: loose.looseSurcharge }], 'INTRA_STATE', Boolean(o.mrp));
  return { goods: fig.netTotal, ...loose, taxable: totals.taxable, gst: totals.gstAmount, total: totals.grandTotal };
}

const one = quote({ base: 2500, qty: 8, packQty: 6 });
eq([one.goods, one.looseQty, one.looseSurcharge, one.taxable, one.gst, one.total], [20000, 2, 250, 20250, 3645, 23895], 'worked example 1');

const two = quote({ base: 2500, qty: 8, packQty: 6, discount: 10 });
eq([two.goods, two.looseSurcharge, two.taxable, two.gst, two.total], [18000, 250, 18250, 3285, 21535], 'worked example 2: a discount never reduces the charge');

const under = quote({ base: 2500, qty: 2, packQty: 6 });
eq([cartonSplit(2, 6), under.looseQty, under.looseSurcharge], [{ boxes: 0, loose: 2 }, 2, 250], 'under one carton');

for (const qty of [6, 12]) {
  const exact = quote({ base: 2500, qty, packQty: 6 });
  eq([exact.looseQty, exact.looseSurcharge, exact.loosePct, cartonLabel(qty, 6)], [0, 0, 0, null], `exact cartons ${qty}`);
}

for (const packQty of [null, 1]) {
  const none = quote({ base: 2500, qty: 8, packQty });
  eq([none.looseQty, none.looseSurcharge, none.total], [0, 0, 23600], `no carton size (${packQty})`);
}

const mrp = quote({ base: 2500, qty: 8, packQty: 6, mrp: true });
eq([mrp.looseQty, mrp.looseSurcharge, mrp.total], [0, 0, 20000], 'MRP line carries nothing');

eq(loosePiece({ base: 999.99, qty: 7, packQty: 6, pct: 5 }).looseSurcharge, 50, 'rounded per piece (999.99 x 5% = 50.00)');
eq(loosePiece({ base: 100.1, qty: 3, packQty: 6, pct: 2.5 }).looseSurcharge, 7.5, 'per piece 2.50, three pieces');
eq([parseLoosePct({ pct: 0 }), parseLoosePct({ pct: 80 }), parseLoosePct({ pct: -1 }), parseLoosePct({ pct: '9' }), parseLoosePct(undefined)], [0, 50, 0, 5, 5], 'percentage parsing');

eq(cartonLabel(8, 6), '1 full carton (6) + 2 loose pcs', 'label');
eq(cartonLabel(13, 6), '2 full cartons (6) + 1 loose pc', 'label plural cartons, one piece');
eq(cartonLabel(2, 6), '2 loose pcs (carton of 6)', 'label under one carton');

const text = buildEnquiryText({ firm: 'Firm', senderName: 'A', senderCode: 'DL1001', recipientName: 'B', target: 'SALESPERSON', items: [{ name: 'Chair', sku: 'C-1', colour: null, qty: 8, packQty: 6 }] });
assert.match(text, /Qty 8 \(1 full carton \(6\) \+ 2 loose pcs\)/);
assert.doesNotMatch(text.replace(/https?:\S+/g, ''), /₹|Rs\.|%|charge|surcharge/i);
checks += 2;

// price-guard is marked server-only, which throws outside Next: answer that one import with an empty module first.
const load = createRequire(__filename);
load.cache[load.resolve('server-only')] = { exports: {} } as NodeJS.Module;
const { assertPriceFree } = load('../src/lib/price-guard') as typeof import('../src/lib/price-guard');

// Dealer payloads pass the price guard with a carton size; any loose-piece money key throws.
assertPriceFree({ packQty: 6, qty: 8 }, 'dealer cart');
for (const key of ['surcharge', 'loose_surcharge', 'looseSurcharge', 'loose_pct', 'loosePct']) {
  assert.throws(() => assertPriceFree({ [key]: 1 }, 'leak'), /price-free|key|leak/i, key);
  checks++;
}

console.log(`check-loose-pieces: ${checks} checks passed`);
