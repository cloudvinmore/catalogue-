/**
 * Reversible realistic Kerala showroom DEMO dataset for Supabase Cloud.
 *
 *   npx tsx scripts/seed-cloud-demo.ts             Dry run: resolves Cloud staff & real products, prints plan (no writes)
 *   npx tsx scripts/seed-cloud-demo.ts --yes       Idempotently seeds demo customers, visits, follow-ups, orders, payments, despatch passes & claim
 *   npx tsx scripts/seed-cloud-demo.ts --remove    Deletes ONLY deterministic demo rows (`de000000-0000-4000-8000-000000000xxx`), leaving real data untouched
 *
 * SAFETY:
 *   - Cloud-first only (uses .env.local NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY; refuses localhost).
 *   - Never prints API keys or secrets. Never creates/modifies/deletes real products, variants, or staff profiles.
 */
import { config } from 'dotenv';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { advanceFigures, lineFigures, maxAdditionalAdvance, orderTotals, presetAdvance, round2, type GstType } from '../src/lib/money';
import { lastTwelvePeriods, rateGstHealth, type FilingState, type GstStatus, type MonthFiling } from '../src/lib/gst/types';
import type { BrandView } from '../src/lib/catalogue-shared';
import type { Segment, VisitChannel } from '../src/lib/customer-shared';

config({ path: '.env.local', quiet: true });

const DEMO_PREFIX = 'de000000-0000-4000-8000-000000000';
const demoId = (n: number) => `${DEMO_PREFIX}${String(n).padStart(3, '0')}`;
const DEMO_RANGE_MIN = demoId(0);
const DEMO_RANGE_MAX = `${DEMO_PREFIX}fff`;
const DEMO_TOKEN = (n: number) => `de000000000040008000000000000${String(n).padStart(3, '0')}`;

const IDS = {
  customers: [demoId(1), demoId(2), demoId(3), demoId(4), demoId(5), demoId(6), demoId(7), demoId(8)],
  visits: [demoId(101), demoId(102), demoId(103), demoId(104), demoId(105), demoId(106)],
  orders: {
    idleDraftB2b: demoId(201),
    idleDraftRetail: demoId(202),
    freshQuotationArch: demoId(203),
    lockedPiPendingPay: demoId(204),
    lockedPiReadyLoad: demoId(205),
    lockedPiGateIssued: demoId(206),
    deliveredPiClaim: demoId(207),
  },
  items: (idx: number) => demoId(300 + idx),
  payments: {
    pendingOffline: demoId(401),
    verifiedReadyLoad: demoId(402),
    verifiedGateIssued: demoId(403),
    verifiedDeliveredFull: demoId(404),
  },
  passes: {
    readyLoad: demoId(501),
    gateIssued: demoId(502),
    exitedDelivered: demoId(503),
  },
  claims: {
    openTransit: demoId(601),
  },
  followups: [demoId(701), demoId(702), demoId(703), demoId(704)],
} as const;

const DEMO_GSTINS = ['32DEMOH1001A1Z5', '32DEMOR1002B1Z5', '32DEMOC1003C1Z5', '32DEMOV1008E1Z5'] as const;

type DbClient = SupabaseClient;
type StaffRow = { id: string; employee_code: string | null; full_name: string; role: string; department: string | null; permissions: Record<string, boolean> | null };
type ProductRow = { id: string; sku_code: string; name: string; brand: 'WESTLA' | 'WONDERWOOD' | 'GENERAL'; dp_price: number; mrp_price: number; gst_rate: number };
type VariantRow = { id: string; product_id: string; variant_sku: string; color_name: string; price_delta: number; images: string[]; is_hero: boolean };
type PickedSku = { product: ProductRow; variant: VariantRow; imagePath: string };

type StaffResolved = {
  owner: StaffRow;
  salesManager: StaffRow;
  sales1: StaffRow;
  sales2: StaffRow;
  accounts: StaffRow;
  warehouse: StaffRow;
};

type LineSpec = { itemId: number; pick: PickedSku; qty: number; discountPct?: number };

const IST_OFFSET_MS = 330 * 60_000;

function istDateYmd(daysOffset = 0, now = new Date()): string {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  ist.setUTCDate(ist.getUTCDate() + daysOffset);
  return ist.toISOString().slice(0, 10);
}

/** Timestamp guaranteed to fall inside today's Asia/Kolkata calendar date and safely <= now. */
function istTodayIso(fractionOfDayElapsed: number, now = new Date()): string {
  const ymd = istDateYmd(0, now);
  const [y, m, d] = ymd.split('-').map(Number);
  const midnightIstMs = Date.UTC(y, m - 1, d, 0, 0, 0) - IST_OFFSET_MS;
  const elapsedMs = Math.max(120_000, now.getTime() - midnightIstMs - 60_000);
  const ts = midnightIstMs + Math.floor(elapsedMs * Math.min(0.95, Math.max(0.05, fractionOfDayElapsed)));
  return new Date(ts).toISOString();
}

function isoHoursAgo(hours: number, now = new Date()): string {
  return new Date(now.getTime() - hours * 3600_000).toISOString();
}

function isoDaysAgo(days: number, now = new Date()): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString();
}

/** Most recent Monday 00:00 IST, so weekly metrics include recent PIs even early in the week. */
function recentThisWeekIso(hoursPreferAgo: number, now = new Date()): string {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const dow = (ist.getUTCDay() + 6) % 7; // Mon = 0
  const monMidnightIstMs = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - dow, 0, 0, 0) - IST_OFFSET_MS;
  const targetMs = Math.max(monMidnightIstMs + 15 * 60_000, now.getTime() - hoursPreferAgo * 3600_000);
  return new Date(Math.min(targetMs, now.getTime() - 5 * 60_000)).toISOString();
}

function buildFilings(mode: 'HEALTHY' | 'HIGH_RISK' | 'CAUTION', now = new Date()): MonthFiling[] {
  const rows: MonthFiling[] = lastTwelvePeriods(now).map((period) => ({ period, gstr1: 'ON_TIME', gstr3b: 'ON_TIME' }));
  const set = (idx: number, gstr1: FilingState, gstr3b: FilingState) => {
    if (rows[idx]) rows[idx] = { period: rows[idx].period, gstr1, gstr3b };
  };
  if (mode === 'HIGH_RISK') {
    for (let i = 7; i < 12; i++) set(i, 'MISSED', 'MISSED');
    set(5, 'LATE', 'MISSED');
    set(6, 'ON_TIME', 'LATE');
  } else if (mode === 'CAUTION') {
    set(2, 'ON_TIME', 'LATE');
    set(6, 'LATE', 'LATE');
    set(8, 'LATE', 'ON_TIME');
    set(10, 'ON_TIME', 'MISSED');
  }
  return rows;
}

async function resolveStaff(db: DbClient): Promise<StaffResolved> {
  const { data, error } = await db
    .from('profiles')
    .select('id, employee_code, full_name, role, department, permissions')
    .eq('is_active', true)
    .eq('approval_status', 'APPROVED')
    .order('employee_code');
  if (error) throw new Error(`Failed reading profiles: ${error.message}`);
  const rows = (data ?? []) as StaffRow[];
  if (!rows.length) throw new Error('No active approved staff found in Cloud.');

  const byCode = (code: string) => rows.find((r) => (r.employee_code ?? '').toUpperCase() === code.toUpperCase());
  const pick = (preferredCode: string, fallback: (r: StaffRow) => boolean, label: string): StaffRow => {
    const found = byCode(preferredCode) ?? rows.find(fallback);
    if (!found) throw new Error(`Could not resolve active staff for ${label} (tried ${preferredCode}).`);
    return found;
  };

  const owner = pick('EMP-001', (r) => r.role === 'super_admin', 'Owner');
  const salesManager = pick(
    'VN1004',
    (r) => r.role === 'manager' && /sales/i.test(r.department ?? ''),
    'Sales Manager',
  );
  const sales1 = pick('IN1027', (r) => r.role === 'sales_staff', 'Sales Executive #1');
  const sales2 = pick(
    'IN1022',
    (r) => r.role === 'sales_staff' && r.id !== sales1.id,
    'Sales Executive #2',
  );
  const accounts = pick(
    'IN1037',
    (r) => (r.role === 'manager' || r.role === 'accounts_staff') && (Boolean(r.permissions?.verify_payments) || /account/i.test(r.department ?? '')),
    'Accounts Manager',
  );
  const warehouse = pick(
    'IN1026',
    (r) => (r.role === 'manager' || r.role === 'warehouse_staff') && (Boolean(r.permissions?.manage_despatch) || /warehouse/i.test(r.department ?? '')),
    'Warehouse Manager',
  );

  return { owner, salesManager, sales1, sales2, accounts, warehouse };
}

async function resolveRealProducts(db: DbClient): Promise<{ byBrand: Record<'WESTLA' | 'WONDERWOOD' | 'GENERAL', PickedSku[]>; all: PickedSku[] }> {
  const { data: prods, error: pErr } = await db
    .from('products')
    .select('id, sku_code, name, brand, dp_price, mrp_price, gst_rate')
    .eq('is_active', true)
    .eq('publish_status', 'PUBLISHED')
    .gt('dp_price', 0)
    .gt('mrp_price', 0)
    .order('created_at', { ascending: false })
    .limit(400);
  if (pErr) throw new Error(`Failed reading products: ${pErr.message}`);
  const products = (prods ?? []) as ProductRow[];
  if (!products.length) throw new Error('No active published priced products found in Cloud.');

  const productIds = products.map((p) => p.id);
  const variants: VariantRow[] = [];
  for (let i = 0; i < productIds.length; i += 100) {
    const chunk = productIds.slice(i, i + 100);
    const { data: vData, error: vErr } = await db
      .from('product_variants')
      .select('id, product_id, variant_sku, color_name, price_delta, images, is_hero')
      .eq('is_active', true)
      .in('product_id', chunk)
      .order('is_hero', { ascending: false });
    if (vErr) throw new Error(`Failed reading product_variants: ${vErr.message}`);
    variants.push(...((vData ?? []) as VariantRow[]));
  }

  const bestVariant = new Map<string, VariantRow>();
  for (const v of variants) {
    const existing = bestVariant.get(v.product_id);
    const hasImg = (v.images?.length ?? 0) > 0;
    const existingHasImg = (existing?.images?.length ?? 0) > 0;
    if (!existing || (!existingHasImg && hasImg) || (hasImg && v.is_hero && !existing.is_hero)) {
      bestVariant.set(v.product_id, v);
    }
  }

  const all: PickedSku[] = [];
  const byBrand: Record<'WESTLA' | 'WONDERWOOD' | 'GENERAL', PickedSku[]> = { WESTLA: [], WONDERWOOD: [], GENERAL: [] };
  for (const p of products) {
    const v = bestVariant.get(p.id);
    const img = v?.images?.[0];
    if (!v || !img) continue;
    const picked = { product: p, variant: v, imagePath: img };
    all.push(picked);
    byBrand[p.brand].push(picked);
  }

  // Fallback: if any product has variants without images, only include if needed so total >= 6.
  if (all.length < 6) {
    for (const p of products) {
      if (bestVariant.has(p.id) && all.some((x) => x.product.id === p.id)) continue;
      const v = variants.find((x) => x.product_id === p.id);
      if (!v) continue;
      const picked = { product: p, variant: v, imagePath: v.images?.[0] ?? '' };
      all.push(picked);
      byBrand[p.brand].push(picked);
    }
  }

  if (all.length < 3) throw new Error(`Need at least 3 active published products with variants in Cloud (found ${all.length}).`);
  return { byBrand, all };
}

function buildOrderNumbers(specs: LineSpec[], tier: 'DP' | 'MRP', gstType: GstType) {
  const computedLines = specs.map((s) => {
    const unitRaw = tier === 'DP' ? Number(s.pick.product.dp_price) : Number(s.pick.product.mrp_price);
    const base = round2(unitRaw + Number(s.pick.variant.price_delta ?? 0));
    const discountValue = s.discountPct ?? 0;
    const discountType = discountValue > 0 ? ('PERCENT' as const) : null;
    const gstRate = Number(s.pick.product.gst_rate ?? 18);
    const fig = lineFigures({ base, qty: s.qty, discountType, discountValue, gstRate });
    return { s, base, discountType, discountValue, gstRate, fig };
  });
  const totals = orderTotals(
    computedLines.map((l) => ({ base: l.base, qty: l.s.qty, netUnit: l.fig.netUnit, gstRate: l.gstRate })),
    gstType,
  );
  return { computedLines, totals };
}

async function seedOrderWithItems(
  db: DbClient,
  opts: {
    id: string;
    customerId: string;
    visitId: string;
    createdBy: string;
    tier: 'DP' | 'MRP';
    gstType: GstType;
    lines: LineSpec[];
    verifiedQtySynced?: boolean;
    notes: string;
    stockNotes?: string;
    createdAt: string;
    updatedAt: string;
  },
) {
  const { data: existing } = await db.from('orders_quotes').select('id, status, doc_number').eq('id', opts.id).maybeSingle();
  const calc = buildOrderNumbers(opts.lines, opts.tier, opts.gstType);
  if (existing) {
    return { alreadyExisted: true, ...calc, existingStatus: existing.status as string };
  }

  const { error: oErr } = await db.from('orders_quotes').insert({
    id: opts.id,
    doc_type: 'DRAFT',
    doc_number: null,
    customer_id: opts.customerId,
    visit_id: opts.visitId,
    created_by: opts.createdBy,
    status: 'DRAFT',
    pricing_tier: opts.tier,
    subtotal: calc.totals.subtotal,
    item_discount_total: calc.totals.itemDiscountTotal,
    advance_paid: 0,
    advance_discount_rate: 10,
    advance_discount_amount: 0,
    advance_payment_mode: null,
    gst_type: opts.gstType,
    gst_amount: calc.totals.gstAmount,
    grand_total: calc.totals.grandTotal,
    balance_payable: calc.totals.grandTotal,
    notes: opts.notes,
    stock_notes: opts.stockNotes ?? null,
    created_at: opts.createdAt,
    updated_at: opts.updatedAt,
  });
  if (oErr) throw new Error(`Insert draft ${opts.id} failed: ${oErr.message}`);

  const itemRows = calc.computedLines.map((l) => ({
    id: IDS.items(l.s.itemId),
    order_id: opts.id,
    product_id: l.s.pick.product.id,
    variant_id: l.s.pick.variant.id,
    sku_snapshot: l.s.pick.variant.variant_sku,
    name_snapshot: l.s.pick.product.name,
    color_snapshot: l.s.pick.variant.color_name,
    image_snapshot: l.s.pick.imagePath || null,
    requested_qty: l.s.qty,
    verified_qty: opts.verifiedQtySynced ? l.s.qty : null,
    base_unit_price: l.base,
    discount_type: l.discountType,
    discount_value: l.discountValue,
    net_unit_price: l.fig.netUnit,
    gst_rate: l.gstRate,
    line_total: l.fig.lineTotal,
    created_at: opts.createdAt,
  }));
  const { error: iErr } = await db.from('order_items').insert(itemRows);
  if (iErr) throw new Error(`Insert items for ${opts.id} failed: ${iErr.message}`);

  return { alreadyExisted: false, ...calc, existingStatus: 'DRAFT' };
}

async function transitionToLockedPi(
  db: DbClient,
  opts: {
    id: string;
    docNumber: string;
    verifiedBy: string;
    verifiedAt: string;
    lockedAt: string;
  },
) {
  const steps: Array<{ label: string; patch: Record<string, unknown> }> = [
    { label: 'PENDING_STOCK_CHECK', patch: { doc_type: 'PI', status: 'PENDING_STOCK_CHECK' } },
    { label: 'STOCK_VERIFIED', patch: { status: 'STOCK_VERIFIED', verified_by: opts.verifiedBy, verified_at: opts.verifiedAt } },
    { label: 'PI_LOCKED', patch: { doc_type: 'PI', doc_number: opts.docNumber, status: 'PI_LOCKED', locked_at: opts.lockedAt } },
  ];
  for (const step of steps) {
    const { error } = await db.from('orders_quotes').update(step.patch).eq('id', opts.id);
    if (error) throw new Error(`Order ${opts.id} -> ${step.label} failed: ${error.message}`);
  }
}

async function seedDataset(db: DbClient, staff: StaffResolved, dryRun: boolean) {
  const now = new Date();
  const { byBrand, all } = await resolveRealProducts(db);
  const usedVariants = new Set<string>();
  const takeFrom = (pool: PickedSku[]): PickedSku => {
    const fresh = pool.find((x) => !usedVariants.has(x.variant.id)) ?? all.find((x) => !usedVariants.has(x.variant.id)) ?? pool[0] ?? all[0];
    usedVariants.add(fresh.variant.id);
    return fresh;
  };
  const westla = byBrand.WESTLA.length ? byBrand.WESTLA : all;
  const wonder = byBrand.WONDERWOOD.length ? byBrand.WONDERWOOD : all;
  const general = byBrand.GENERAL.length ? byBrand.GENERAL : all;

  const p1 = takeFrom(westla);
  const p2 = takeFrom(wonder);
  const p3 = takeFrom(general);
  const p4 = takeFrom(westla);
  const p5 = takeFrom(wonder);
  const p6 = takeFrom(all);

  type CustomerSeed = {
    id: string;
    full_name: string;
    mobile_number: string;
    whatsapp_number: string | null;
    business_name: string | null;
    segment: Segment;
    gstin: string | null;
    gst_health_status: 'HEALTHY' | 'CAUTION' | 'HIGH_RISK' | 'NOT_CHECKED';
    billing_address: string | null;
    shipping_address: string | null;
    assigned_salesman_id: string;
    default_brand_view: BrandView;
    visit_count: number;
    last_visited_at: string;
    profile_complete: boolean;
    notes: string;
    created_by: string;
    created_at: string;
  };
  const customers: CustomerSeed[] = [
    {
      id: IDS.customers[0],
      full_name: 'Rafeek Ahmed',
      mobile_number: '9000010001',
      whatsapp_number: '9000010001',
      business_name: 'Malabar Home Furnishings',
      segment: 'B2B_REGISTERED' as Segment,
      gstin: DEMO_GSTINS[0],
      gst_health_status: 'HEALTHY' as const,
      billing_address: '14/288, Pandikkad Road, Manjeri, Malappuram, Kerala 676121',
      shipping_address: 'Malabar Warehouse Bay 2, Manjeri Bypass, Malappuram, Kerala 676121',
      assigned_salesman_id: staff.salesManager.id,
      default_brand_view: 'BOTH' as BrandView,
      visit_count: 3,
      last_visited_at: istTodayIso(0.25, now),
      profile_complete: true,
      notes: 'DEMO: Healthy GST dealer (12/12 on time). Long-standing dealer partner.',
      created_by: staff.salesManager.id,
      created_at: isoDaysAgo(45, now),
    },
    {
      id: IDS.customers[1],
      full_name: 'Sajith Menon',
      mobile_number: '9000010002',
      whatsapp_number: '9000010002',
      business_name: 'Calicut Comfort Traders',
      segment: 'B2B_REGISTERED' as Segment,
      gstin: DEMO_GSTINS[1],
      gst_health_status: 'HIGH_RISK' as const,
      billing_address: '9/112, Mavoor Road, Kozhikode, Kerala 673004',
      shipping_address: '9/112, Mavoor Road, Kozhikode, Kerala 673004',
      assigned_salesman_id: staff.salesManager.id,
      default_brand_view: 'WESTLA' as BrandView,
      visit_count: 1,
      last_visited_at: isoDaysAgo(2, now),
      profile_complete: true,
      notes: 'DEMO: GST registration Cancelled/Suspended with missed returns — advance payment / cash only.',
      created_by: staff.salesManager.id,
      created_at: isoDaysAgo(14, now),
    },
    {
      id: IDS.customers[2],
      full_name: 'Pradeep Varghese',
      mobile_number: '9000010003',
      whatsapp_number: '9000010003',
      business_name: 'Thrissur Timber & Seating',
      segment: 'B2B_REGISTERED' as Segment,
      gstin: DEMO_GSTINS[2],
      gst_health_status: 'CAUTION' as const,
      billing_address: '22/504, MG Road, Thrissur, Kerala 680001',
      shipping_address: 'Thrissur South Godown, Ollur Industrial Estate, Kerala 680306',
      assigned_salesman_id: staff.sales1.id,
      default_brand_view: 'WONDERWOOD' as BrandView,
      visit_count: 1,
      last_visited_at: isoDaysAgo(1, now),
      profile_complete: true,
      notes: 'DEMO: Active GSTIN with 4 late/missed filings over 12 months (Caution / Medium risk).',
      created_by: staff.sales1.id,
      created_at: isoDaysAgo(20, now),
    },
    {
      id: IDS.customers[3],
      full_name: 'Basheer K',
      mobile_number: '9000010004',
      whatsapp_number: '9000010004',
      business_name: 'Kottakkal Furniture Mart',
      segment: 'B2B_UNREGISTERED' as Segment,
      gstin: null,
      gst_health_status: 'NOT_CHECKED' as const,
      billing_address: 'Near Changuvetty Junction, Kottakkal, Malappuram, Kerala 676503',
      shipping_address: 'Near Changuvetty Junction, Kottakkal, Malappuram, Kerala 676503',
      assigned_salesman_id: staff.sales2.id,
      default_brand_view: 'WESTLA' as BrandView,
      visit_count: 2,
      last_visited_at: isoDaysAgo(1, now),
      profile_complete: true,
      notes: 'DEMO: Unregistered B2B dealer without GSTIN.',
      created_by: staff.sales2.id,
      created_at: isoDaysAgo(30, now),
    },
    {
      id: IDS.customers[4],
      full_name: 'Fathima Niyas',
      mobile_number: '9000010005',
      whatsapp_number: '9000010005',
      business_name: null,
      segment: 'RETAIL' as Segment,
      gstin: null,
      gst_health_status: 'NOT_CHECKED' as const,
      billing_address: 'Noor Mahal Villa, Down Hill, Malappuram, Kerala 676519',
      shipping_address: 'Noor Mahal Villa, Down Hill, Malappuram, Kerala 676519',
      assigned_salesman_id: staff.sales1.id,
      default_brand_view: 'BOTH' as BrandView,
      visit_count: 1,
      last_visited_at: isoDaysAgo(4, now),
      profile_complete: true,
      notes: 'DEMO: Retail home buyer — strictly MRP locked across all brands.',
      created_by: staff.sales1.id,
      created_at: isoDaysAgo(4, now),
    },
    {
      id: IDS.customers[5],
      full_name: 'Ar. Arjun Menon',
      mobile_number: '9000010006',
      whatsapp_number: '9000010006',
      business_name: 'Studio Line Architects',
      segment: 'ARCHITECT_DESIGNER' as Segment,
      gstin: null,
      gst_health_status: 'NOT_CHECKED' as const,
      billing_address: '402 Skyline Plaza, Panampilly Nagar, Kochi, Ernakulam, Kerala 682036',
      shipping_address: 'Project Site: Marine Drive Penthouse, Kochi, Kerala 682031',
      assigned_salesman_id: staff.sales1.id,
      default_brand_view: 'BOTH' as BrandView,
      visit_count: 2,
      last_visited_at: istTodayIso(0.55, now),
      profile_complete: true,
      notes: 'DEMO: Architect & interior design studio — strictly MRP locked; interested in WhatsApp Lookbook PDF.',
      created_by: staff.sales1.id,
      created_at: isoDaysAgo(10, now),
    },
    {
      id: IDS.customers[6],
      full_name: 'Nikhil Raj',
      mobile_number: '9000010007',
      whatsapp_number: null,
      business_name: 'Kannur Living Spaces',
      segment: 'B2B_REGISTERED' as Segment,
      gstin: null,
      gst_health_status: 'NOT_CHECKED' as const,
      billing_address: null,
      shipping_address: null,
      assigned_salesman_id: staff.sales2.id,
      default_brand_view: 'WONDERWOOD' as BrandView,
      visit_count: 1,
      last_visited_at: istTodayIso(0.7, now),
      profile_complete: false,
      notes: 'DEMO: Incomplete Expo quick capture — needs GSTIN & billing address completed.',
      created_by: staff.sales2.id,
      created_at: istTodayIso(0.7, now),
    },
    {
      id: IDS.customers[7],
      full_name: 'Suresh Nair',
      mobile_number: '9000010008',
      whatsapp_number: '9000010008',
      business_name: 'Palakkad Grand Furniture',
      segment: 'B2B_REGISTERED' as Segment,
      gstin: DEMO_GSTINS[3],
      gst_health_status: 'HEALTHY' as const,
      billing_address: '7/45, Robinson Road, Palakkad, Kerala 678001',
      shipping_address: 'Palakkad Grand Showroom & Depot, NH 544 Bypass, Palakkad, Kerala 678007',
      assigned_salesman_id: staff.salesManager.id,
      default_brand_view: 'BOTH' as BrandView,
      visit_count: 4,
      last_visited_at: istTodayIso(0.85, now),
      profile_complete: true,
      notes: 'DEMO: Returning VIP dealer with pending payment PI, verified PIs, and delivered history.',
      created_by: staff.salesManager.id,
      created_at: isoDaysAgo(60, now),
    },
  ];

  const gstConfigs: { gstin: string; legal_name: string; trade_name: string; status: GstStatus; address: string | null; mode: 'HEALTHY' | 'HIGH_RISK' | 'CAUTION' }[] = [
    {
      gstin: DEMO_GSTINS[0],
      legal_name: 'Malabar Home Furnishings Private Limited',
      trade_name: 'Malabar Home Furnishings',
      status: 'Active',
      address: customers[0].billing_address,
      mode: 'HEALTHY',
    },
    {
      gstin: DEMO_GSTINS[1],
      legal_name: 'Calicut Comfort Traders LLP',
      trade_name: 'Calicut Comfort Traders',
      status: 'Cancelled',
      address: customers[1].billing_address,
      mode: 'HIGH_RISK',
    },
    {
      gstin: DEMO_GSTINS[2],
      legal_name: 'Thrissur Timber & Seating Enterprises',
      trade_name: 'Thrissur Timber & Seating',
      status: 'Active',
      address: customers[2].billing_address,
      mode: 'CAUTION',
    },
    {
      gstin: DEMO_GSTINS[3],
      legal_name: 'Palakkad Grand Furniture Private Limited',
      trade_name: 'Palakkad Grand Furniture',
      status: 'Active',
      address: customers[7].billing_address,
      mode: 'HEALTHY',
    },
  ];
  const gstRows = gstConfigs.map((g) => {
    const filing_history = buildFilings(g.mode, now);
    return {
      gstin: g.gstin,
      legal_name: g.legal_name,
      trade_name: g.trade_name,
      status: g.status,
      address: g.address,
      filing_history,
      health_rating: rateGstHealth(g.status, filing_history),
      raw_response: { source: 'demo-seed', note: 'Synthetic Kerala demo GST record' },
      fetched_at: isoHoursAgo(2, now),
      expires_at: new Date(now.getTime() + 30 * 86_400_000).toISOString(),
    };
  });

  const visits = [
    {
      id: IDS.visits[0],
      customer_id: IDS.customers[0],
      handled_by: staff.sales1.id,
      channel: 'PHONE' as VisitChannel,
      brand_presented: 'BOTH' as BrandView,
      interested_categories: ['Living', 'Seating'],
      interested_product_ids: [p1.product.id, p2.product.id],
      visit_notes: 'Phone check-in regarding Manjeri showroom restock and new Westla models.',
      visited_at: istTodayIso(0.25, now),
    },
    {
      id: IDS.visits[1],
      customer_id: IDS.customers[5],
      handled_by: staff.sales1.id,
      channel: 'SHOWROOM' as VisitChannel,
      brand_presented: 'BOTH' as BrandView,
      interested_categories: ['Executive', 'Dining'],
      interested_product_ids: [p1.product.id, p2.product.id, p3.product.id, p4.product.id],
      visit_notes: 'Selected 4 hero pieces for Marine Drive penthouse; asked for Lookbook PDF & Quotation.',
      visited_at: istTodayIso(0.55, now),
    },
    {
      id: IDS.visits[2],
      customer_id: IDS.customers[6],
      handled_by: staff.sales2.id,
      channel: 'EXPO' as VisitChannel,
      brand_presented: 'WONDERWOOD' as BrandView,
      interested_categories: ['Dining'],
      interested_product_ids: [p2.product.id, p5.product.id],
      visit_notes: 'Quick Expo booth capture; dealer will send GST certificate on WhatsApp.',
      visited_at: istTodayIso(0.7, now),
    },
    {
      id: IDS.visits[3],
      customer_id: IDS.customers[7],
      handled_by: staff.salesManager.id,
      channel: 'FIELD' as VisitChannel,
      brand_presented: 'BOTH' as BrandView,
      interested_categories: ['Living', 'Storage'],
      interested_product_ids: [p1.product.id, p3.product.id, p6.product.id],
      visit_notes: 'Field showroom visit in Palakkad; reviewed new PI and requested Lookbook shortlist.',
      visited_at: istTodayIso(0.85, now),
    },
    {
      id: IDS.visits[4],
      customer_id: IDS.customers[1],
      handled_by: staff.salesManager.id,
      channel: 'SHOWROOM' as VisitChannel,
      brand_presented: 'WESTLA' as BrandView,
      interested_categories: ['Seating'],
      interested_product_ids: [p4.product.id],
      visit_notes: 'Flagged GST Cancelled in check; informed dealer 100% advance required.',
      visited_at: isoDaysAgo(2, now),
    },
    {
      id: IDS.visits[5],
      customer_id: IDS.customers[4],
      handled_by: staff.sales1.id,
      channel: 'PHONE' as VisitChannel,
      brand_presented: 'BOTH' as BrandView,
      interested_categories: ['Bedroom'],
      interested_product_ids: [p2.product.id, p5.product.id],
      visit_notes: 'Retail family enquiry from Malappuram on MRP catalogue.',
      visited_at: isoDaysAgo(4, now),
    },
  ];

  const followups = [
    {
      id: IDS.followups[0],
      customer_id: IDS.customers[1],
      visit_id: IDS.visits[4],
      assigned_to: staff.salesManager.id,
      due_date: istDateYmd(-1, now),
      note: 'GST High Risk flagged — confirm full NEFT advance before raising PI.',
      status: 'OPEN',
      created_by: staff.salesManager.id,
    },
    {
      id: IDS.followups[1],
      customer_id: IDS.customers[0],
      visit_id: IDS.visits[0],
      assigned_to: staff.salesManager.id,
      due_date: istDateYmd(0, now),
      note: 'Follow up on 6-day open B2B draft for Manjeri showroom display units.',
      status: 'OPEN',
      created_by: staff.salesManager.id,
    },
    {
      id: IDS.followups[2],
      customer_id: IDS.customers[5],
      visit_id: IDS.visits[1],
      assigned_to: staff.sales1.id,
      due_date: istDateYmd(0, now),
      note: 'Send WhatsApp Shortlist Lookbook PDF + QT-2026-9001 to Studio Line Architects.',
      status: 'OPEN',
      created_by: staff.sales1.id,
    },
    {
      id: IDS.followups[3],
      customer_id: IDS.customers[6],
      visit_id: IDS.visits[2],
      assigned_to: staff.sales1.id,
      due_date: istDateYmd(2, now),
      note: 'Collect GSTIN and billing address to complete Kannur Living Spaces Expo capture.',
      status: 'OPEN',
      created_by: staff.sales2.id,
    },
  ];

  console.log(`\n${new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).host} — Cloud Demo Seed Plan`);
  console.log('Staff resolved:');
  console.log(`  Owner            : ${staff.owner.employee_code} · ${staff.owner.full_name}`);
  console.log(`  Sales Manager    : ${staff.salesManager.employee_code} · ${staff.salesManager.full_name}`);
  console.log(`  Sales #1 / #2    : ${staff.sales1.employee_code} · ${staff.sales1.full_name} / ${staff.sales2.employee_code} · ${staff.sales2.full_name}`);
  console.log(`  Accounts Manager : ${staff.accounts.employee_code} · ${staff.accounts.full_name}`);
  console.log(`  Warehouse Manager: ${staff.warehouse.employee_code} · ${staff.warehouse.full_name}`);
  console.log(`Real products selected (${byBrand.WESTLA.length} WESTLA, ${byBrand.WONDERWOOD.length} WONDERWOOD, ${byBrand.GENERAL.length} GENERAL available):`);
  for (const p of [p1, p2, p3, p4, p5, p6]) {
    console.log(`  [${p.product.brand}] ${p.variant.variant_sku} · ${p.product.name} (${p.variant.color_name}) DP ₹${p.product.dp_price} / MRP ₹${p.product.mrp_price}`);
  }
  console.log('Demo records planned:');
  console.log(`  Customers : ${customers.length} (${customers.map((c) => `${c.business_name || c.full_name} [${c.segment}${c.gstin ? `/${c.gst_health_status}` : ''}${!c.profile_complete ? '/Incomplete' : ''}]`).join(', ')})`);
  console.log(`  Visits    : ${visits.length} across SHOWROOM, PHONE, EXPO, FIELD`);
  console.log('  Orders/PIs: 2 Idle Drafts (6d, 4d), 1 Fresh Quotation (QT-2026-9001), 4 Locked/Delivered PIs (PI-2026-9001..9004)');
  console.log('  Despatch  : GP-2026-9001 (READY_FOR_PACKING), GP-2026-9002 (LOADED_GATE_PASS_ISSUED), GP-2026-9003 (EXITED_GATE)');
  console.log('  Claim     : 1 OPEN TRANSIT_DAMAGE claim against PI-2026-9004');
  console.log(`  Follow-ups: ${followups.length} OPEN (1 overdue, 2 due today, 1 due in 2 days)`);

  if (dryRun) {
    console.log('\nDry run complete: zero rows written. Re-run with --yes to seed Supabase Cloud.');
    return;
  }

  // 1. Customers & GST cache
  for (const c of customers) {
    const { error } = await db.from('customers').upsert(c, { onConflict: 'id' });
    if (error) throw new Error(`Upsert customer ${c.full_name} failed: ${error.message}`);
  }
  for (const g of gstRows) {
    const { error } = await db.from('gst_cache').upsert(g, { onConflict: 'gstin' });
    if (error) throw new Error(`Upsert gst_cache ${g.gstin} failed: ${error.message}`);
  }

  // 2. Customer Visits
  for (const v of visits) {
    const { error } = await db.from('customer_visits').upsert(v, { onConflict: 'id' });
    if (error) throw new Error(`Upsert visit ${v.id} failed: ${error.message}`);
  }

  // 3. Orders & PIs
  // 3a. Idle Draft #1 (6 days old - B2B DP)
  await seedOrderWithItems(db, {
    id: IDS.orders.idleDraftB2b,
    customerId: IDS.customers[0],
    visitId: IDS.visits[0],
    createdBy: staff.salesManager.id,
    tier: 'DP',
    gstType: 'INTRA_STATE',
    lines: [
      { itemId: 1, pick: p1, qty: 4 },
      { itemId: 2, pick: p3, qty: 2 },
    ],
    notes: 'DEMO Idle Draft (6 days): Showroom restock pending confirmation.',
    createdAt: isoDaysAgo(6, now),
    updatedAt: isoDaysAgo(6, now),
  });

  // 3b. Idle Draft #2 (4 days old - Retail MRP)
  await seedOrderWithItems(db, {
    id: IDS.orders.idleDraftRetail,
    customerId: IDS.customers[4],
    visitId: IDS.visits[5],
    createdBy: staff.sales1.id,
    tier: 'MRP',
    gstType: 'INTRA_STATE',
    lines: [
      { itemId: 3, pick: p2, qty: 1 },
      { itemId: 4, pick: p5, qty: 1 },
    ],
    notes: 'DEMO Idle Draft (4 days): Retail bedroom set enquiry.',
    createdAt: isoDaysAgo(4, now),
    updatedAt: isoDaysAgo(4, now),
  });

  // 3c. Fresh Quotation (Today - Architect MRP)
  const freshQt = await seedOrderWithItems(db, {
    id: IDS.orders.freshQuotationArch,
    customerId: IDS.customers[5],
    visitId: IDS.visits[1],
    createdBy: staff.sales1.id,
    tier: 'MRP',
    gstType: 'INTRA_STATE',
    lines: [
      { itemId: 5, pick: p1, qty: 2 },
      { itemId: 6, pick: p2, qty: 1 },
      { itemId: 7, pick: p3, qty: 2 },
    ],
    notes: 'DEMO Quotation: Studio Line Marine Drive project — MRP pricing tier.',
    createdAt: istTodayIso(0.6, now),
    updatedAt: istTodayIso(0.6, now),
  });
  if (!freshQt.alreadyExisted || freshQt.existingStatus === 'DRAFT') {
    const { error } = await db
      .from('orders_quotes')
      .update({ doc_type: 'QUOTATION', doc_number: 'QT-2026-9001', status: 'QUOTATION_SENT' })
      .eq('id', IDS.orders.freshQuotationArch);
    if (error) throw new Error(`Finalize demo quotation failed: ${error.message}`);
  }

  // 3d. Locked PI #1 (Pending Payment Verification - B2B DP)
  const pi1 = await seedOrderWithItems(db, {
    id: IDS.orders.lockedPiPendingPay,
    customerId: IDS.customers[7],
    visitId: IDS.visits[3],
    createdBy: staff.salesManager.id,
    tier: 'DP',
    gstType: 'INTRA_STATE',
    lines: [
      { itemId: 8, pick: p1, qty: 3 },
      { itemId: 9, pick: p4, qty: 2 },
    ],
    verifiedQtySynced: true,
    notes: 'DEMO PI #1: Offline NEFT advance waiting for Accounts verification.',
    stockNotes: 'All 5 units verified in Rack B2.',
    createdAt: recentThisWeekIso(30, now),
    updatedAt: recentThisWeekIso(26, now),
  });
  if (!pi1.alreadyExisted) {
    await transitionToLockedPi(db, {
      id: IDS.orders.lockedPiPendingPay,
      docNumber: 'PI-2026-9001',
      verifiedBy: staff.warehouse.id,
      verifiedAt: recentThisWeekIso(24, now),
      lockedAt: recentThisWeekIso(22, now),
    });
    const advAmt1 = presetAdvance(pi1.totals.grandTotal, 0, 10, 25);
    const advFig1 = advanceFigures(pi1.totals.grandTotal, 0, advAmt1, 10);
    const { error: pErr1 } = await db.from('order_payments').upsert(
      {
        id: IDS.payments.pendingOffline,
        order_id: IDS.orders.lockedPiPendingPay,
        mode: 'BANK_TRANSFER',
        amount: advAmt1,
        reference: 'NEFTHDFC2026DEMO01',
        utr_number: 'HDFCR520261205001',
        payment_method: 'NEFT',
        recorded_by: staff.salesManager.id,
        verified_status: 'PENDING',
        created_at: recentThisWeekIso(2, now),
      },
      { onConflict: 'id' },
    );
    if (pErr1) throw new Error(`Insert payment 401 failed: ${pErr1.message}`);
    const { error: uErr1 } = await db
      .from('orders_quotes')
      .update({
        advance_paid: advFig1.advancePaid,
        advance_discount_amount: advFig1.discount,
        balance_payable: advFig1.balance,
        advance_payment_mode: 'BANK_TRANSFER',
        status: advFig1.status,
      })
      .eq('id', IDS.orders.lockedPiPendingPay);
    if (uErr1) throw new Error(`Advance update PI #1 failed: ${uErr1.message}`);
  }

  // 3e. Locked PI #2 (Payment Verified -> Warehouse Ready to Load - B2B DP)
  const pi2 = await seedOrderWithItems(db, {
    id: IDS.orders.lockedPiReadyLoad,
    customerId: IDS.customers[0],
    visitId: IDS.visits[0],
    createdBy: staff.salesManager.id,
    tier: 'DP',
    gstType: 'INTRA_STATE',
    lines: [
      { itemId: 10, pick: p2, qty: 2 },
      { itemId: 11, pick: p6, qty: 3 },
    ],
    verifiedQtySynced: true,
    notes: 'DEMO PI #2: Payment verified by Accounts — ready in Warehouse /despatch.',
    stockNotes: 'Stock inspected & reserved for Manjeri dispatch.',
    createdAt: recentThisWeekIso(20, now),
    updatedAt: recentThisWeekIso(18, now),
  });
  if (!pi2.alreadyExisted) {
    await transitionToLockedPi(db, {
      id: IDS.orders.lockedPiReadyLoad,
      docNumber: 'PI-2026-9002',
      verifiedBy: staff.warehouse.id,
      verifiedAt: recentThisWeekIso(16, now),
      lockedAt: recentThisWeekIso(15, now),
    });
    const advAmt2 = presetAdvance(pi2.totals.grandTotal, 0, 10, 50);
    const advFig2 = advanceFigures(pi2.totals.grandTotal, 0, advAmt2, 10);
    // Insert deterministic despatch pass BEFORE verified payment so trigger reuses it cleanly.
    const { error: dpErr1 } = await db.from('despatch_passes').upsert(
      {
        id: IDS.passes.readyLoad,
        order_id: IDS.orders.lockedPiReadyLoad,
        pass_number: 'GP-2026-9001',
        gate_token: DEMO_TOKEN(501),
        status: 'READY_FOR_PACKING',
        packed_items: {},
        warehouse_note: 'Ready at Bay A — scheduled for Manjeri afternoon lorry.',
        created_at: recentThisWeekIso(6, now),
      },
      { onConflict: 'id' },
    );
    if (dpErr1) throw new Error(`Insert despatch_pass 501 failed: ${dpErr1.message}`);
    const { error: pErr2 } = await db.from('order_payments').upsert(
      {
        id: IDS.payments.verifiedReadyLoad,
        order_id: IDS.orders.lockedPiReadyLoad,
        mode: 'BANK_TRANSFER',
        amount: advAmt2,
        reference: 'RTGSSBI2026DEMO02',
        utr_number: 'SBINR520261205002',
        payment_method: 'RTGS',
        recorded_by: staff.salesManager.id,
        verified_status: 'VERIFIED',
        verified_by: staff.accounts.id,
        verified_at: recentThisWeekIso(6, now),
        verification_note: 'Credited in INDFURN Federal Bank A/C.',
        created_at: recentThisWeekIso(8, now),
      },
      { onConflict: 'id' },
    );
    if (pErr2) throw new Error(`Insert payment 402 failed: ${pErr2.message}`);
    const { error: uErr2 } = await db
      .from('orders_quotes')
      .update({
        advance_paid: advFig2.advancePaid,
        advance_discount_amount: advFig2.discount,
        balance_payable: advFig2.balance,
        advance_payment_mode: 'BANK_TRANSFER',
        status: advFig2.status,
      })
      .eq('id', IDS.orders.lockedPiReadyLoad);
    if (uErr2) throw new Error(`Advance update PI #2 failed: ${uErr2.message}`);
  }

  // 3f. Locked PI #3 (Gate Pass Issued -> Ready for Security Scan - B2B DP)
  const pi3 = await seedOrderWithItems(db, {
    id: IDS.orders.lockedPiGateIssued,
    customerId: IDS.customers[3],
    visitId: IDS.visits[3],
    createdBy: staff.sales2.id,
    tier: 'DP',
    gstType: 'INTRA_STATE',
    lines: [
      { itemId: 12, pick: p3, qty: 4 },
      { itemId: 13, pick: p5, qty: 2 },
    ],
    verifiedQtySynced: true,
    notes: 'DEMO PI #3: Loaded & Gate Pass QR issued for KL10AB4455.',
    stockNotes: 'Loaded onto tempo KL10AB4455.',
    createdAt: recentThisWeekIso(18, now),
    updatedAt: recentThisWeekIso(14, now),
  });
  if (!pi3.alreadyExisted) {
    await transitionToLockedPi(db, {
      id: IDS.orders.lockedPiGateIssued,
      docNumber: 'PI-2026-9003',
      verifiedBy: staff.warehouse.id,
      verifiedAt: recentThisWeekIso(12, now),
      lockedAt: recentThisWeekIso(10, now),
    });
    const advAmt3 = presetAdvance(pi3.totals.grandTotal, 0, 10, 50);
    const advFig3 = advanceFigures(pi3.totals.grandTotal, 0, advAmt3, 10);
    const { error: dpErr2 } = await db.from('despatch_passes').upsert(
      {
        id: IDS.passes.gateIssued,
        order_id: IDS.orders.lockedPiGateIssued,
        pass_number: 'GP-2026-9002',
        gate_token: DEMO_TOKEN(502),
        status: 'LOADED_GATE_PASS_ISSUED',
        packed_items: { [IDS.items(12)]: true, [IDS.items(13)]: true },
        vehicle_number: 'KL10AB4455',
        driver_name: 'Salim K',
        driver_phone: '9000020011',
        warehouse_note: 'All 6 packages strapped and tarpaulin sealed.',
        issued_by: staff.warehouse.id,
        issued_at: recentThisWeekIso(3, now),
        created_at: recentThisWeekIso(5, now),
      },
      { onConflict: 'id' },
    );
    if (dpErr2) throw new Error(`Insert despatch_pass 502 failed: ${dpErr2.message}`);
    const { error: pErr3 } = await db.from('order_payments').upsert(
      {
        id: IDS.payments.verifiedGateIssued,
        order_id: IDS.orders.lockedPiGateIssued,
        mode: 'CASH',
        amount: advAmt3,
        reference: 'CASH-RCV-9003',
        payment_method: 'CASH',
        recorded_by: staff.sales2.id,
        verified_status: 'VERIFIED',
        verified_by: staff.accounts.id,
        verified_at: recentThisWeekIso(5, now),
        verification_note: 'Cash receipt verified by Accounts.',
        created_at: recentThisWeekIso(7, now),
      },
      { onConflict: 'id' },
    );
    if (pErr3) throw new Error(`Insert payment 403 failed: ${pErr3.message}`);
    const { error: uErr3 } = await db
      .from('orders_quotes')
      .update({
        advance_paid: advFig3.advancePaid,
        advance_discount_amount: advFig3.discount,
        balance_payable: advFig3.balance,
        advance_payment_mode: 'CASH',
        status: advFig3.status,
      })
      .eq('id', IDS.orders.lockedPiGateIssued);
    if (uErr3) throw new Error(`Advance update PI #3 failed: ${uErr3.message}`);
  }

  // 3g. Delivered PI #4 (Delivered 3 days ago + Open Damage Claim)
  const pi4 = await seedOrderWithItems(db, {
    id: IDS.orders.deliveredPiClaim,
    customerId: IDS.customers[7],
    visitId: IDS.visits[3],
    createdBy: staff.salesManager.id,
    tier: 'DP',
    gstType: 'INTRA_STATE',
    lines: [
      { itemId: 14, pick: p1, qty: 2 },
      { itemId: 15, pick: p2, qty: 2 },
    ],
    verifiedQtySynced: true,
    notes: 'DEMO PI #4: Delivered to Palakkad 3 days ago; 1 transit claim logged.',
    stockNotes: 'Dispatched cleanly via KL09CC7788.',
    createdAt: isoDaysAgo(5, now),
    updatedAt: isoDaysAgo(5, now),
  });
  if (!pi4.alreadyExisted) {
    await transitionToLockedPi(db, {
      id: IDS.orders.deliveredPiClaim,
      docNumber: 'PI-2026-9004',
      verifiedBy: staff.warehouse.id,
      verifiedAt: isoDaysAgo(4, now),
      lockedAt: isoDaysAgo(4, now),
    });
    const fullAmt4 = maxAdditionalAdvance(pi4.totals.grandTotal, 0, 10);
    const advFig4 = advanceFigures(pi4.totals.grandTotal, 0, fullAmt4, 10);
    const exitedAt = isoDaysAgo(3, now);
    const { error: dpErr3 } = await db.from('despatch_passes').upsert(
      {
        id: IDS.passes.exitedDelivered,
        order_id: IDS.orders.deliveredPiClaim,
        pass_number: 'GP-2026-9003',
        gate_token: DEMO_TOKEN(503),
        status: 'EXITED_GATE',
        packed_items: { [IDS.items(14)]: true, [IDS.items(15)]: true },
        vehicle_number: 'KL09CC7788',
        driver_name: 'Hameed M',
        driver_phone: '9000020012',
        warehouse_note: 'Delivered to Palakkad depot.',
        issued_by: staff.warehouse.id,
        issued_at: isoDaysAgo(3, now),
        exited_by: staff.owner.id,
        exited_at: exitedAt,
        created_at: isoDaysAgo(4, now),
      },
      { onConflict: 'id' },
    );
    if (dpErr3) throw new Error(`Insert despatch_pass 503 failed: ${dpErr3.message}`);
    const { error: pErr4 } = await db.from('order_payments').upsert(
      {
        id: IDS.payments.verifiedDeliveredFull,
        order_id: IDS.orders.deliveredPiClaim,
        mode: 'PAYMENT_LINK',
        amount: fullAmt4,
        reference: 'PAYLINK-DEMO-9004',
        utr_number: 'PAY9004DEMO',
        payment_method: 'upi',
        recorded_by: staff.salesManager.id,
        verified_status: 'VERIFIED',
        verified_by: staff.accounts.id,
        verified_at: isoDaysAgo(4, now),
        verification_note: 'Online payment link settled.',
        created_at: isoDaysAgo(4, now),
      },
      { onConflict: 'id' },
    );
    if (pErr4) throw new Error(`Insert payment 404 failed: ${pErr4.message}`);
    const { error: uErr4 } = await db
      .from('orders_quotes')
      .update({
        advance_paid: advFig4.advancePaid,
        advance_discount_amount: advFig4.discount,
        balance_payable: advFig4.balance,
        advance_payment_mode: 'PAYMENT_LINK',
        status: 'FULLY_PAID',
        delivered_at: exitedAt,
        delivered_by: staff.warehouse.id,
      })
      .eq('id', IDS.orders.deliveredPiClaim);
    if (uErr4) throw new Error(`Deliver update PI #4 failed: ${uErr4.message}`);
  }

  // 4. Open Damage Claim against Delivered PI #4
  const { data: existingClaim } = await db.from('damage_claims').select('id').eq('id', IDS.claims.openTransit).maybeSingle();
  if (!existingClaim) {
    const { error: cErr } = await db.from('damage_claims').insert({
      id: IDS.claims.openTransit,
      order_id: IDS.orders.deliveredPiClaim,
      order_item_id: IDS.items(14),
      customer_id: IDS.customers[7],
      product_id: p1.product.id,
      variant_id: p1.variant.id,
      sku_scanned: p1.variant.variant_sku,
      quantity: 1,
      claim_type: 'TRANSIT_DAMAGE',
      photos: [],
      video_path: null,
      notes: 'DEMO Claim: Right armrest edge scuff reported at Palakkad unloading.',
      status: 'OPEN',
      logged_by: staff.sales1.id,
      created_at: isoDaysAgo(2, now),
    });
    if (cErr) throw new Error(`Insert damage_claim 601 failed: ${cErr.message}`);
  }

  // 5. Sales Follow-Up Reminders
  for (const f of followups) {
    const { error } = await db.from('customer_followups').upsert(f, { onConflict: 'id' });
    if (error) throw new Error(`Upsert followup ${f.id} failed: ${error.message}`);
  }

  console.log('\nSeeded demo summary:');
  console.log('  Customers & GST Health:');
  for (const c of customers) {
    console.log(`    - ${c.business_name || c.full_name} (${c.segment}${c.gstin ? `, GSTIN ${c.gstin}, ${c.gst_health_status}` : ''}${!c.profile_complete ? ', INCOMPLETE' : ''})`);
  }
  console.log('  Orders / Quotations / PIs:');
  console.log(`    - Draft (6d idle)  : ${IDS.orders.idleDraftB2b} · ₹${(await seedOrderTotalRead(db, IDS.orders.idleDraftB2b)).toFixed(2)}`);
  console.log(`    - Draft (4d idle)  : ${IDS.orders.idleDraftRetail} · ₹${(await seedOrderTotalRead(db, IDS.orders.idleDraftRetail)).toFixed(2)}`);
  console.log(`    - QT-2026-9001     : ${IDS.orders.freshQuotationArch} · Quotation (Architect MRP)`);
  console.log(`    - PI-2026-9001     : ${IDS.orders.lockedPiPendingPay} · Pending Accounts payment verification`);
  console.log(`    - PI-2026-9002     : ${IDS.orders.lockedPiReadyLoad} · GP-2026-9001 (READY_FOR_PACKING)`);
  console.log(`    - PI-2026-9003     : ${IDS.orders.lockedPiGateIssued} · GP-2026-9002 (LOADED_GATE_PASS_ISSUED · Token INDFURN-GP:${DEMO_TOKEN(502)})`);
  console.log(`    - PI-2026-9004     : ${IDS.orders.deliveredPiClaim} · GP-2026-9003 (EXITED_GATE · Delivered + 1 OPEN damage claim)`);
  console.log(`  Follow-ups           : ${followups.length} OPEN (${followups.map((f) => f.due_date).join(', ')})`);
}

async function seedOrderTotalRead(db: DbClient, id: string): Promise<number> {
  const { data } = await db.from('orders_quotes').select('grand_total').eq('id', id).maybeSingle();
  return Number(data?.grand_total ?? 0);
}

async function removeDataset(db: DbClient) {
  const [{ count: realProductsBefore }, { count: realStaffBefore }] = await Promise.all([
    db.from('products').select('id', { count: 'exact', head: true }),
    db.from('profiles').select('id', { count: 'exact', head: true }),
  ]);

  // Discover all deterministic demo IDs plus any user-created child records referencing them during demo tests.
  const { data: custRows } = await db.from('customers').select('id').gte('id', DEMO_RANGE_MIN).lte('id', DEMO_RANGE_MAX);
  const demoCustomerIds = [...new Set([...IDS.customers, ...(custRows ?? []).map((r) => r.id as string)])];

  const { data: orderRows } = await db
    .from('orders_quotes')
    .select('id, doc_number, status, delivered_at')
    .or(`and(id.gte.${DEMO_RANGE_MIN},id.lte.${DEMO_RANGE_MAX}),customer_id.in.(${demoCustomerIds.join(',')})`);
  const demoOrders = (orderRows ?? []) as { id: string; doc_number: string | null; status: string; delivered_at: string | null }[];
  const demoOrderIds = demoOrders.map((o) => o.id);

  const { data: passRows } = demoOrderIds.length
    ? await db.from('despatch_passes').select('id').or(`and(id.gte.${DEMO_RANGE_MIN},id.lte.${DEMO_RANGE_MAX}),order_id.in.(${demoOrderIds.join(',')})`)
    : await db.from('despatch_passes').select('id').gte('id', DEMO_RANGE_MIN).lte('id', DEMO_RANGE_MAX);
  const demoPassIds = [...new Set([...Object.values(IDS.passes), ...(passRows ?? []).map((r) => r.id as string)])];

  const deletedCounts: Record<string, number> = {};

  // 1. damage_claims
  {
    const orParts = [`and(id.gte.${DEMO_RANGE_MIN},id.lte.${DEMO_RANGE_MAX})`, `customer_id.in.(${demoCustomerIds.join(',')})`];
    if (demoOrderIds.length) orParts.push(`order_id.in.(${demoOrderIds.join(',')})`);
    const { data, error } = await db.from('damage_claims').delete().or(orParts.join(',')).select('id');
    if (error) throw new Error(`Delete damage_claims failed: ${error.message}`);
    deletedCounts.damage_claims = data?.length ?? 0;
  }

  // 2. gate_vehicle_logs (only rows linked to demo passes or demo range)
  if (demoPassIds.length) {
    const { data, error } = await db
      .from('gate_vehicle_logs')
      .delete()
      .or(`and(id.gte.${DEMO_RANGE_MIN},id.lte.${DEMO_RANGE_MAX}),despatch_pass_id.in.(${demoPassIds.join(',')})`)
      .select('id');
    if (error) throw new Error(`Delete gate_vehicle_logs failed: ${error.message}`);
    deletedCounts.gate_vehicle_logs = data?.length ?? 0;
  }

  // 3. despatch_passes
  {
    const orParts = [`and(id.gte.${DEMO_RANGE_MIN},id.lte.${DEMO_RANGE_MAX})`];
    if (demoOrderIds.length) orParts.push(`order_id.in.(${demoOrderIds.join(',')})`);
    const { data, error } = await db.from('despatch_passes').delete().or(orParts.join(',')).select('id');
    if (error) throw new Error(`Delete despatch_passes failed: ${error.message}`);
    deletedCounts.despatch_passes = data?.length ?? 0;
  }

  // 4. payment_links & order_payments (on delete restrict against orders_quotes)
  if (demoOrderIds.length) {
    const { data: pl, error: plErr } = await db.from('payment_links').delete().in('order_id', demoOrderIds).select('id');
    if (plErr) throw new Error(`Delete payment_links failed: ${plErr.message}`);
    deletedCounts.payment_links = pl?.length ?? 0;
  }
  {
    const orParts = [`and(id.gte.${DEMO_RANGE_MIN},id.lte.${DEMO_RANGE_MAX})`];
    if (demoOrderIds.length) orParts.push(`order_id.in.(${demoOrderIds.join(',')})`);
    const { data: op, error: opErr } = await db.from('order_payments').delete().or(orParts.join(',')).select('id');
    if (opErr) throw new Error(`Delete order_payments failed: ${opErr.message}`);
    deletedCounts.order_payments = op?.length ?? 0;
  }

  // 5. orders_quotes (and cascading order_items)
  // Note: Postgres immutability triggers (`orders_guard_locked`, `orders_guard_status`, `orders_guard_delivery`)
  // intentionally prevent REST deletion of ADVANCE_PAID / FULLY_PAID / delivered PIs even as service_role.
  // Non-delivered PI_LOCKED orders can transition PI_LOCKED -> CANCELLED and then be deleted cleanly.
  const remainingLockedOrders: { id: string; doc_number: string | null; status: string }[] = [];
  let deletedOrders = 0;
  for (const o of demoOrders) {
    if (o.status === 'PI_LOCKED' && !o.delivered_at) {
      await db.from('orders_quotes').update({ status: 'CANCELLED' }).eq('id', o.id);
    }
    const { error } = await db.from('orders_quotes').delete().eq('id', o.id);
    if (error) {
      remainingLockedOrders.push({ id: o.id, doc_number: o.doc_number, status: o.status });
    } else {
      deletedOrders++;
    }
  }
  deletedCounts.orders_quotes = deletedOrders;

  // 6. customer_followups & customer_visits & gst_cache
  {
    const { data: fu, error: fuErr } = await db
      .from('customer_followups')
      .delete()
      .or(`and(id.gte.${DEMO_RANGE_MIN},id.lte.${DEMO_RANGE_MAX}),customer_id.in.(${demoCustomerIds.join(',')})`)
      .select('id');
    if (fuErr) throw new Error(`Delete customer_followups failed: ${fuErr.message}`);
    deletedCounts.customer_followups = fu?.length ?? 0;

    const { data: cv, error: cvErr } = await db
      .from('customer_visits')
      .delete()
      .or(`and(id.gte.${DEMO_RANGE_MIN},id.lte.${DEMO_RANGE_MAX}),customer_id.in.(${demoCustomerIds.join(',')})`)
      .select('id');
    if (cvErr) throw new Error(`Delete customer_visits failed: ${cvErr.message}`);
    deletedCounts.customer_visits = cv?.length ?? 0;

    const { data: gc, error: gcErr } = await db.from('gst_cache').delete().in('gstin', [...DEMO_GSTINS]).select('gstin');
    if (gcErr) throw new Error(`Delete gst_cache failed: ${gcErr.message}`);
    deletedCounts.gst_cache = gc?.length ?? 0;
  }

  // 7. customers (those not still referenced by remaining immutable demo PIs)
  let deletedCustomers = 0;
  const keptCustomers: string[] = [];
  for (const cid of demoCustomerIds) {
    const { data, error } = await db.from('customers').delete().eq('id', cid).select('id');
    if (error) {
      keptCustomers.push(cid);
    } else if (data?.length) {
      deletedCustomers++;
    }
  }
  deletedCounts.customers = deletedCustomers;

  const [{ count: realProductsAfter }, { count: realStaffAfter }] = await Promise.all([
    db.from('products').select('id', { count: 'exact', head: true }),
    db.from('profiles').select('id', { count: 'exact', head: true }),
  ]);

  console.log('\nDemo cleanup summary (via Supabase REST API):');
  for (const [tbl, n] of Object.entries(deletedCounts)) console.log(`  ${tbl.padEnd(20)}: deleted ${n}`);
  console.log(`Safety check: products ${realProductsBefore} -> ${realProductsAfter}, profiles ${realStaffBefore} -> ${realStaffAfter} (untouched).`);

  if (remainingLockedOrders.length) {
    console.log('\nNotice: The following immutable demo PIs are protected by Postgres triggers');
    console.log('(orders_guard_locked / orders_guard_status / orders_guard_delivery forbid REST deletion of ADVANCE_PAID / FULLY_PAID / delivered PIs):');
    for (const r of remainingLockedOrders) console.log(`  - ${r.doc_number ?? r.id} (${r.status})`);
    console.log('\nTo wipe those final immutable demo PIs + their linked demo customers cleanly in Supabase Cloud SQL Editor, run:');
    console.log(`
begin;
alter table public.orders_quotes disable trigger orders_guard_locked;
alter table public.orders_quotes disable trigger orders_guard_status;
alter table public.orders_quotes disable trigger orders_guard_delivery;
alter table public.order_items disable trigger order_items_guard_locked;
delete from public.damage_claims where order_id::text like '${DEMO_PREFIX}%' or customer_id::text like '${DEMO_PREFIX}%';
delete from public.despatch_passes where order_id::text like '${DEMO_PREFIX}%';
delete from public.order_payments where order_id::text like '${DEMO_PREFIX}%';
delete from public.payment_links where order_id::text like '${DEMO_PREFIX}%';
delete from public.order_items where order_id::text like '${DEMO_PREFIX}%';
delete from public.orders_quotes where id::text like '${DEMO_PREFIX}%' or customer_id::text like '${DEMO_PREFIX}%';
delete from public.customers where id::text like '${DEMO_PREFIX}%';
alter table public.order_items enable trigger order_items_guard_locked;
alter table public.orders_quotes enable trigger orders_guard_delivery;
alter table public.orders_quotes enable trigger orders_guard_status;
alter table public.orders_quotes enable trigger orders_guard_locked;
commit;`.trim());
  }
}

async function main() {
  const args = process.argv.slice(2);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local.');
  if (/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url)) {
    throw new Error('.env.local points at a local Supabase instance. This script is Cloud-only.');
  }

  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  if (args.includes('--remove')) {
    await removeDataset(db);
    return;
  }

  const staff = await resolveStaff(db);
  await seedDataset(db, staff, !args.includes('--yes'));
}

main().catch((e) => {
  console.error(`\nFailed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
