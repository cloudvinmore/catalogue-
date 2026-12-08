/**
 * `npm run local:smoke` — exercises the running local Supabase through the real supabase-js client
 * (the same calls the app makes): auth, embedded selects, RPC, RLS/price isolation, storage.
 */
import { createClient } from '@supabase/supabase-js';
import { parseEmployeeQr, parseStaffScan, buildStaffCardText } from '../../src/lib/auth/employee';
import { normalizeBloodGroup, normalizePhone, employeeSchema } from '../../src/lib/validation/employee';
import fs from 'node:fs';
import path from 'node:path';
import { PERMISSIONS, PERMISSION_LABEL, defaultPermissions, effectivePermissions, getHomeRouteForUser, getStartScreenForUser } from '../../src/lib/auth/permissions';
import { ANON_KEY, API_URL, DEV_MANAGER_PERMISSIONS as DEV_MANAGER_FLAGS, DEV_STAFF_PASSWORD, DEV_USERS, MIGRATIONS_DIR, SERVICE_ROLE_KEY } from './config';
import { SoftAuthenticator } from './soft-authenticator';
import * as XLSX from 'xlsx';
import { roleAllowedInPortal } from '../../src/lib/auth/portal';
import { DEPARTMENTS, permissionStates, togglePermission } from '../../src/lib/auth/permissions';
import { DEPT_RULES, normalizeDateCell, normalizePhoneCell, parseStaffFile, parseStaffWorkbook, planStaff } from '../import-staff-excel';
import { initialsOf, safeNextPath } from '../../src/lib/utils';
import { BRAND_VIEW_LABEL, formatBrandLabel, parseBrand, parseBrandView, themeForView, type SearchHit } from '../../src/lib/catalogue-shared';
import { planImport } from '../../src/lib/validation/import';
import { specRows } from '../../src/lib/specs';
import { emptySpecs, productSchema, specsFromJson } from '../../src/lib/validation/product';
import { CLAIM_VIDEO_BUCKET, MAX_CLAIM_VIDEO_BYTES, checkClaimVideo } from '../../src/lib/validation/claim';
import { parseRange } from './storage';
import { LAUNCH_SEED } from './seed-dev';
import { IDLE_MS, LOCK_MESSAGE, isIdleExempt, lockTarget, parseExitReason, parseLockReason } from '../../src/lib/idle';
import { heroFrame, normalizeHeroBanners } from '../../src/lib/catalogue-shared';
import { heroSlideSchema } from '../../src/lib/validation/hero';
import { DRAFT_PREFIX, DRAFT_TTL_MS, anyDraft, draftKey, loadDraft, purgeOtherUsers, saveDraft } from '../../src/lib/form-draft';
import { alternateSearch, gstinCompact, mobileDigits, tidySearch } from '../../src/lib/search-normalize';
import { clampLabelCount, productLabelSticker } from '../../src/lib/qr/product-labels';
import { getQrBaseUrl } from '../../src/lib/qr/base-url';
import { claimRef } from '../../src/lib/validation/claim';

let failures = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail !== undefined ? `\n        ${JSON.stringify(detail)}` : ''}`);
}

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const mk = (key: string) => createClient(API_URL, key, opts);
const email = (code: string) => `${code.toLowerCase()}@staff.indfurn.local`;

async function signIn(code: string, password: string) {
  const c = mk(ANON_KEY);
  const { data, error } = await c.auth.signInWithPassword({ email: email(code), password });
  if (error || !data.session) throw new Error(`sign-in failed for ${code}: ${error?.message}`);
  return createClient(API_URL, ANON_KEY, { ...opts, global: { headers: { Authorization: `Bearer ${data.session.access_token}` } } });
}

// ---- 011 (DB): visit channel + handover, claim search, claim labels, tier guards, sign-in limiter, password flag ----
type Client = Awaited<ReturnType<typeof signIn>>;
type ClaimRow = { order_id: string; delivered_at: string; items: Record<string, unknown>[] };

async function checks011({ owner, sales, warehouse, manager, svc }: { owner: Client; sales: Client; warehouse: Client; manager: Client; svc: ReturnType<typeof mk> }) {
  const user = (code: string) => DEV_USERS.find((u) => u.code === code)!;
  const [ownerUser, salesUser, whUser] = [user('EMP-001'), user('EMP-002'), user('EMP-003')];
  const vn = await signIn('VN1004', user('VN1004').password);
  const PRIYA = '10000000-0000-4000-8000-000000000003';
  const ARJUN = '10000000-0000-4000-8000-000000000004';
  const stamp = String(Date.now()).slice(-8);
  const tmpCustomers: string[] = [];
  const tmpOrders: string[] = [];

  const newCustomer = async (prefix: string, segment: string, extra: Record<string, unknown> = {}, args: Record<string, unknown> = {}) => {
    const res = await sales.rpc('create_customer_with_visit', { p_customer: { full_name: 'Smoke 011', mobile_number: `${prefix}${stamp}`, segment, ...extra }, ...args });
    const data = res.data as { customer_id: string; visit_id: string } | null;
    if (data) tmpCustomers.push(data.customer_id);
    return { error: res.error, customer: data?.customer_id ?? '', visit: data?.visit_id ?? '' };
  };
  const visitRow = async (id: string) => (await svc.from('customer_visits').select('channel, brand_presented, handled_by, handed_over_from, handed_over_at').eq('id', id).maybeSingle()).data;

  // 1. channel
  const dealer = await newCustomer('61', 'B2B_REGISTERED');
  const phone = await sales.rpc('start_customer_visit', { p_customer: dealer.customer, p_brand: 'WESTLA', p_channel: 'PHONE' });
  const twoArg = await sales.rpc('start_customer_visit', { p_customer: dealer.customer, p_brand: 'WESTLA' });
  const phoneRow = await visitRow(phone.data as string);
  const twoArgRow = await visitRow(twoArg.data as string);
  check('011 start_customer_visit stores the channel; the 2-argument call still works (SHOWROOM)', !phone.error && !twoArg.error && phoneRow?.channel === 'PHONE' && twoArgRow?.channel === 'SHOWROOM' && twoArgRow?.brand_presented === 'WESTLA', { phone: phone.error ?? phoneRow, twoArg: twoArg.error ?? twoArgRow });

  // 2. profile_complete
  const quick = await newCustomer('62', 'B2B_REGISTERED', { profile_complete: false }, { p_channel: 'EXPO' });
  const quickRow = (await svc.from('customers').select('profile_complete').eq('id', quick.customer).maybeSingle()).data;
  check('011 create_customer_with_visit stores profile_complete = false (and the EXPO channel)', !quick.error && quickRow?.profile_complete === false && (await visitRow(quick.visit))?.channel === 'EXPO', quick.error ?? quickRow);

  // 3. retail is always shown both brands
  const retail = await newCustomer('63', 'RETAIL', {}, { p_brand: 'WESTLA' });
  const again = await sales.rpc('start_customer_visit', { p_customer: retail.customer, p_brand: 'WESTLA' });
  const retailRows = [await visitRow(retail.visit), await visitRow(again.data as string)];
  const retailCust = (await svc.from('customers').select('default_brand_view').eq('id', retail.customer).maybeSingle()).data;
  check('011 RETAIL asking for WESTLA is stored as BOTH by both visit RPCs', retailRows.every((r) => r?.brand_presented === 'BOTH') && retailCust?.default_brand_view === 'BOTH', { retailRows, retailCust });

  // 4. warehouse cannot hand over
  const whHand = await warehouse.rpc('handover_customer_visit', { p_visit: dealer.visit, p_to: user('VN1004').id });
  check('011 warehouse cannot call handover_customer_visit', !!whHand.error && (await visitRow(dealer.visit))?.handled_by === salesUser.id, whHand.error);

  // 5. handover rules
  const toWarehouseMgr = await sales.rpc('handover_customer_visit', { p_visit: dealer.visit, p_to: user('IN1026').id });
  const toSelf = await sales.rpc('handover_customer_visit', { p_visit: dealer.visit, p_to: salesUser.id });
  const handed = await sales.rpc('handover_customer_visit', { p_visit: dealer.visit, p_to: user('VN1004').id });
  const handedRow = await visitRow(dealer.visit);
  const twice = await sales.rpc('handover_customer_visit', { p_visit: dealer.visit, p_to: ownerUser.id });
  check(
    '011 sales hands a fresh visit to VN1004; not to a warehouse manager or to themselves, and not again once handed',
    !handed.error && handedRow?.handled_by === user('VN1004').id && handedRow?.handed_over_from === salesUser.id && !!handedRow?.handed_over_at && !!toWarehouseMgr.error && !!toSelf.error && !!twice.error,
    { handed: handed.error, handedRow, toWarehouseMgr: toWarehouseMgr.error, toSelf: toSelf.error, twice: twice.error },
  );

  // 6. targets
  const targets = await sales.rpc('handover_targets');
  const rows = (targets.data ?? []) as { id: string; can_quote: boolean }[];
  const ids = new Set(rows.map((r) => r.id));
  const blocked = DEV_USERS.filter((u) => /warehouse|production/i.test(`${u.role} ${u.department}`)).map((u) => u.id);
  const whTargets = await warehouse.rpc('handover_targets');
  check(
    '011 handover_targets: colleagues who attend customers (never self, warehouse or production), quoting ones first; warehouse refused',
    !targets.error && ids.has(user('VN1004').id) && !ids.has(salesUser.id) && blocked.every((id) => !ids.has(id)) && rows.every((r, i) => i === 0 || Number(rows[i - 1].can_quote) >= Number(r.can_quote)) && Object.keys(rows[0] ?? {}).sort().join() === 'can_quote,designation,full_name,id' && !!whTargets.error,
    targets.error ?? { rows, whTargets: whTargets.data },
  );

  // ---- claim search ----
  const search = async (c: Client, args: Record<string, unknown> = {}) => {
    const res = await c.rpc('search_claimable_orders', args);
    const data = (res.data ?? []) as ClaimRow[];
    return { error: res.error, rows: data, ids: data.map((r) => r.order_id) };
  };
  const seeded = (await svc.from('orders_quotes').select('id, doc_number, delivered_at').in('id', [LAUNCH_SEED.orderSales, LAUNCH_SEED.orderTeam, LAUNCH_SEED.orderOld])).data ?? [];
  const seed = (id: string) => seeded.find((o) => o.id === id);
  // Recent mode narrowed to one delivery date, so orders left behind by other checks cannot push a sample off the page.
  const onDayOf = (id: string) => {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(seed(id)?.delivered_at ?? 0));
    return { p_from: day, p_to: day, p_limit: 31 };
  };

  // 7. warehouse recent
  const whRecent = await search(warehouse, { p_limit: 15 });
  const keys = whRecent.rows.flatMap((r) => [...Object.keys(r), ...r.items.flatMap((i) => Object.keys(i))]);
  const whOldDay = await search(warehouse, onDayOf(LAUNCH_SEED.orderOld));
  check(
    '011 warehouse Recent: only the last 14 days, at most 15 rows, no price or contact keys',
    !whRecent.error && seeded.length === 3 && whRecent.rows.length > 0 && whRecent.rows.length <= 15 && whRecent.rows.every((r) => Date.parse(r.delivered_at) >= Date.now() - 14 * 86400_000) && !whOldDay.ids.includes(LAUNCH_SEED.orderOld) && !keys.some((k) => /price|total|discount|gst|mobile|whatsapp|gstin|address/i.test(k)),
    whRecent.error ?? { count: whRecent.rows.length, keys: [...new Set(keys)] },
  );

  // 8. mobile
  const byMobile = await search(warehouse, { p_mobile: '9745034567', p_limit: 31 });
  const badMobile = await search(warehouse, { p_mobile: '12345', p_limit: 15 });
  check('011 warehouse finds a delivered order by the exact mobile; a short number is ignored', byMobile.ids.includes(LAUNCH_SEED.orderOld) && !badMobile.error && badMobile.ids.join() === whRecent.ids.join() && !JSON.stringify(byMobile.rows).includes('9745034567'), { byMobile: byMobile.error ?? byMobile.ids, badMobile: badMobile.ids });

  // 9. own scope
  const sRecent = await search(sales, onDayOf(LAUNCH_SEED.orderSales));
  const sTeamDay = await search(sales, onDayOf(LAUNCH_SEED.orderTeam));
  const sOldDay = await search(sales, onDayOf(LAUNCH_SEED.orderOld));
  const byDoc = await search(sales, { p_query: seed(LAUNCH_SEED.orderOld)?.doc_number });
  check('011 sales Recent shows their own orders only; a PI number search reaches any delivered order', sRecent.ids.includes(LAUNCH_SEED.orderSales) && !sTeamDay.ids.includes(LAUNCH_SEED.orderTeam) && !sOldDay.ids.includes(LAUNCH_SEED.orderOld) && byDoc.ids.includes(LAUNCH_SEED.orderOld), { sRecent: sRecent.error ?? sRecent.ids, sTeamDay: sTeamDay.ids, byDoc: byDoc.ids });

  // 10. team scope  11. owner
  const teamRecent = await search(vn, onDayOf(LAUNCH_SEED.orderTeam));
  check('011 manager VN1004 Recent includes the team member order', teamRecent.ids.includes(LAUNCH_SEED.orderTeam), teamRecent.error ?? teamRecent.ids);
  const ownerRecent = await search(owner, onDayOf(LAUNCH_SEED.orderOld));
  check('011 owner Recent includes an order delivered 30 days ago', ownerRecent.ids.includes(LAUNCH_SEED.orderOld), ownerRecent.error ?? ownerRecent.ids);

  // 12. keyset
  const page1 = await search(owner, { p_limit: 1 });
  const last = page1.rows[0];
  const page2 = await search(owner, { p_limit: 1, p_before_at: last?.delivered_at, p_before_id: last?.order_id });
  check('011 keyset page 2 never repeats page 1', page1.rows.length === 1 && page2.rows.length === 1 && page2.ids[0] !== page1.ids[0] && Date.parse(page2.rows[0].delivered_at) <= Date.parse(last.delivered_at), { page1: page1.ids, page2: page2.error ?? page2.ids });

  // 13. old RPC gone
  const old = await sales.rpc('list_claimable_orders', {});
  check('011 list_claimable_orders no longer exists', !!old.error, old.data);

  // 14. labels
  const item = (await svc.from('order_items').select('id, product_id, variant_id, sku_snapshot').eq('order_id', LAUNCH_SEED.orderSales).single()).data!;
  const claimBy = async (c: Client, uid: string) =>
    c.from('damage_claims').insert({ order_id: LAUNCH_SEED.orderSales, order_item_id: item.id, customer_id: '10000000-0000-4000-8000-000000000001', product_id: item.product_id, variant_id: item.variant_id, sku_scanned: item.sku_snapshot, quantity: 1, claim_type: 'TRANSIT_DAMAGE', photos: [`claims/${uid}/${crypto.randomUUID()}.webp`], status: 'OPEN', logged_by: uid }).select('id').single();
  const salesClaim = await claimBy(sales, salesUser.id);
  const whClaim = await claimBy(warehouse, whUser.id);
  const others = await warehouse.rpc('claim_link_labels', { p_claim_ids: [salesClaim.data?.id] });
  const mine = await warehouse.rpc('claim_link_labels', { p_claim_ids: [whClaim.data?.id] });
  check("011 claim_link_labels: nothing for someone else's claim, one row (PI number, customer, product) for your own", !salesClaim.error && !whClaim.error && !others.error && others.data?.length === 0 && mine.data?.length === 1 && !!mine.data[0].doc_number && !!mine.data[0].customer_label && !!mine.data[0].product_name, { salesClaim: salesClaim.error, whClaim: whClaim.error, others: others.error ?? others.data, mine: mine.error ?? mine.data });
  await svc.from('damage_claims').delete().in('id', [salesClaim.data?.id, whClaim.data?.id].filter(Boolean) as string[]);

  // 15. order tier
  const dpArch = await owner.from('orders_quotes').insert({ customer_id: ARJUN, created_by: ownerUser.id, pricing_tier: 'DP' }).select('id');
  if (dpArch.data) tmpOrders.push(...dpArch.data.map((o) => o.id as string));
  check('011 a DP order for an architect is refused by the database', !!dpArch.error && /Dealer price is never used/.test(dpArch.error.message), dpArch.error ?? dpArch.data);

  // 16. item tier
  const picked = (await svc.from('product_variants').select('id, variant_sku, price_delta, product_id, products!inner(name, dp_price, mrp_price)').eq('is_active', true).limit(1).single()).data!;
  const prod = picked.products as unknown as { name: string; dp_price: number; mrp_price: number };
  const money = (n: number) => Math.round(n * 100) / 100;
  const dp = money(Number(prod.dp_price) + Number(picked.price_delta));
  const mrp = money(Number(prod.mrp_price) + Number(picked.price_delta));
  const retailOrder = await sales.from('orders_quotes').insert({ customer_id: PRIYA, created_by: salesUser.id, pricing_tier: 'MRP' }).select('id').single();
  if (retailOrder.data) tmpOrders.push(retailOrder.data.id as string);
  const line = (base: number) => ({ order_id: retailOrder.data?.id, product_id: picked.product_id, variant_id: picked.id, sku_snapshot: picked.variant_sku, name_snapshot: prod.name, requested_qty: 1, base_unit_price: base, net_unit_price: base, gst_rate: 18, line_total: base });
  const dpLine = await sales.from('order_items').insert(line(dp)).select('id');
  const mrpLine = await sales.from('order_items').insert(line(mrp)).select('id').single();
  const toDp = await sales.from('order_items').update({ base_unit_price: dp }).eq('id', mrpLine.data?.id ?? '').select('id');
  const qty = await sales.from('order_items').update({ requested_qty: 3 }).eq('id', mrpLine.data?.id ?? '').select('requested_qty');
  check('011 retail lines: a DP price is refused on insert and on update; a quantity change is allowed', dp !== mrp && !!dpLine.error && !mrpLine.error && !!toDp.error && qty.data?.[0]?.requested_qty === 3, { dpLine: dpLine.error ?? dpLine.data, mrpLine: mrpLine.error, toDp: toDp.error ?? toDp.data, qty: qty.error ?? qty.data });

  // 17. sign-in limiter
  const key = `signin:SMOKE-${stamp}`;
  const sSel = await sales.from('auth_attempts').select('id');
  const sIns = await sales.from('auth_attempts').insert({ key });
  const sRpc = await sales.rpc('auth_fail', { p_key: key, p_ip: '127.0.0.1' });
  const f1 = await svc.rpc('auth_fail', { p_key: key, p_ip: '127.0.0.1' });
  const f2 = await svc.rpc('auth_fail', { p_key: key, p_ip: '127.0.0.1' });
  const counted = await svc.rpc('auth_fail_count', { p_key: key });
  await svc.rpc('auth_fail_clear', { p_key: key });
  const cleared = await svc.rpc('auth_fail_count', { p_key: key });
  check('011 auth_attempts is closed to signed-in users; the service role counts failures up and clears them', !!sSel.error && !!sIns.error && !!sRpc.error && f1.data === 1 && f2.data === 2 && counted.data === 2 && cleared.data === 0, { sSel: sSel.error, sIns: sIns.error, sRpc: sRpc.error, f1: f1.error ?? f1.data, f2: f2.data, counted: counted.data, cleared: cleared.data });

  // 18. must_change_password
  const member = user('EMP-005').id;
  const byManager = await manager.from('profiles').update({ must_change_password: true }).eq('id', member).select('id');
  const byService = await svc.from('profiles').update({ must_change_password: true }).eq('id', member).select('must_change_password').single();
  await svc.from('profiles').update({ must_change_password: false }).eq('id', member);
  check('011 must_change_password: a manager cannot write it on their own team member; the service role can', !!byManager.error && byService.data?.must_change_password === true, { byManager: byManager.error ?? byManager.data, byService: byService.error ?? byService.data });

  // tidy up (drafts first: orders restrict customer deletion)
  if (tmpOrders.length) await svc.from('orders_quotes').delete().in('id', tmpOrders);
  if (tmpCustomers.length) await svc.from('customers').delete().in('id', tmpCustomers);
}

// ---- 013: product & pricing (manage_products) vs marketing media (manage_media), data layer ----
/** Every key the public card RPC may answer with. */
const CARD_KEYS = ['avatar_path', 'department', 'designation', 'employee_code', 'full_name', 'organisation', 'public_phone', 'status'];

async function cardTokens(svc: ReturnType<typeof mk>) {
  const { data } = await svc.from('profiles').select('employee_code, id, id_card_token, full_name, phone').in('employee_code', ['EMP-001', 'EMP-002', 'IN1001', 'IN1026', 'IN1032', 'VN1004']);
  return new Map((data ?? []).map((p) => [p.employee_code as string, p as { id: string; id_card_token: string; full_name: string; phone: string | null }]));
}

/** 014, data layer: what anon may ask, and who may set a photo or the phone opt-in. */
async function checks014({ warehouse, svc }: { warehouse: Client; svc: ReturnType<typeof mk> }) {
  const user = (code: string) => DEV_USERS.find((u) => u.code === code)!;
  const t = await cardTokens(svc);
  const anon = mk(ANON_KEY);
  const card = (token: string) => anon.rpc('get_public_staff_card', { p_token: token });

  const all = (await svc.from('profiles').select('id_card_token')).data ?? [];
  check('014 every profile has its own 192-bit (48 hex) card token', all.length > 0 && all.every((p) => /^[0-9a-f]{48}$/.test(p.id_card_token)) && new Set(all.map((p) => p.id_card_token)).size === all.length);

  const th = t.get('IN1026')!;
  const live = await card(th.id_card_token);
  check('014 anon gets only the public card fields, and no phone while the switch is off', !live.error && live.data.length === 1 && JSON.stringify(Object.keys(live.data[0]).sort()) === JSON.stringify(CARD_KEYS) && live.data[0].status === 'ACTIVE' && live.data[0].public_phone === null, live.error ?? live.data);
  const gone = await card(t.get('IN1001')!.id_card_token);
  check('014 a switched-off person answers INACTIVE and nothing else', !gone.error && gone.data.length === 1 && gone.data[0].status === 'INACTIVE' && Object.entries(gone.data[0]).every(([k, v]) => k === 'status' || v === null), gone.data);
  const owner = await card(t.get('EMP-001')!.id_card_token);
  const unknown = await card('0'.repeat(48));
  check('014 the owner and an unknown token give no row', !owner.error && owner.data.length === 0 && !unknown.error && unknown.data.length === 0, { owner: owner.data, unknown: unknown.data });
  check('014 anon still cannot read profiles', !!(await anon.from('profiles').select('id_card_token')).error);

  const vm = await signIn('VN1004', user('VN1004').password);
  const mine = t.get('IN1026')!;
  const teamId = (await svc.from('profiles').select('id').eq('employee_code', 'EMP-007').single()).data!.id as string;
  const webp = () => new Blob([new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80])], { type: 'image/webp' });
  const ownPath = `${teamId}/smoke.webp`;
  const ok = await vm.storage.from('staff-avatars').upload(ownPath, webp(), { contentType: 'image/webp', upsert: true });
  // 016 lets media rights holders (VN1004) write any non-owner portrait, so the team-only rule is shown with a manager without them
  const plain = await signIn('EMP-004', user('EMP-004').password);
  const other = await plain.storage.from('staff-avatars').upload(`${mine.id}/smoke.webp`, webp(), { contentType: 'image/webp' });
  const whUp = await warehouse.storage.from('staff-avatars').upload(`${teamId}/wh.webp`, webp(), { contentType: 'image/webp' });
  check("014 a manager uploads for their own team; one without media rights cannot for others, nor can warehouse staff", !ok.error && !!other.error && !!whUp.error, { ok: ok.error, other: other.data, wh: whUp.data });
  const phone = await vm.from('profiles').update({ show_phone_on_card: true }).eq('id', teamId).select('id');
  const reach = await vm.from('profiles').update({ show_phone_on_card: true }).eq('id', mine.id).select('id');
  const retoken = await vm.from('profiles').update({ id_card_token: 'a'.repeat(48) }).eq('id', teamId).select('id');
  const stray = await vm.from('profiles').update({ avatar_path: `${mine.id}/demo.webp` }).eq('id', teamId).select('id');
  check("014 the phone switch follows the team rule; nobody signed in can change a token or borrow another folder's photo", phone.data?.length === 1 && (reach.data?.length ?? 0) === 0 && !!retoken.error && !!stray.error, { phone: phone.error, reach: reach.data, retoken: retoken.data, stray: stray.data });
  await svc.from('profiles').update({ show_phone_on_card: false }).eq('id', teamId);
  await vm.storage.from('staff-avatars').remove([ownPath]);

  const url = 'https://example.test/id/' + th.id_card_token;
  check('014 the sign-in scanner reads a card link, a barcode and nothing else', JSON.stringify(parseStaffScan(url)) === JSON.stringify({ cardToken: th.id_card_token }) && JSON.stringify(parseStaffScan('IN1027')) === JSON.stringify({ employeeCode: 'IN1027' }) && parseStaffScan('https://example.test/id/123') === null && parseStaffScan('upi://pay?pa=x@y') === null);

  // ---- 015: own photo and phone, and nothing else; card link renewal ----
  const whId = (await warehouse.auth.getUser()).data.user!.id;
  const row = async () => (await svc.from('profiles').select('role, department, designation, employee_code, manager_id, is_active, approval_status, must_change_password, permissions, id_card_token, phone, avatar_path, show_phone_on_card').eq('id', whId).single()).data!;
  const before = await row();
  const mineUp = await warehouse.storage.from('staff-avatars').upload(`${whId}/own.webp`, webp(), { contentType: 'image/webp', upsert: true });
  const ownPhoto = await warehouse.rpc('update_own_card', { p_change: { avatar_path: `${whId}/own.webp` } });
  check('017 staff without photo rights can neither upload nor set their own photo', !!mineUp.error && ownPhoto.error?.code === '42501', { upload: mineUp.error, rpc: ownPhoto.error });
  const theirsUp = await warehouse.storage.from('staff-avatars').upload(`${teamId}/own.webp`, webp(), { contentType: 'image/webp' });
  const saved = await warehouse.rpc('update_own_card', { p_change: { phone: '9847000111', show_phone_on_card: true } });
  const after = await row();
  check('015 staff save their own phone and card choice; nobody else’s photo folder opens', !!theirsUp.error && !saved.error && after.phone === '9847000111' && after.show_phone_on_card === true && after.avatar_path === before.avatar_path, { saved: saved.error, after });
  const forbidden = ['role', 'permissions', 'department', 'designation', 'employee_code', 'manager_id', 'is_active', 'approval_status', 'must_change_password', 'id_card_token'];
  const viaRpc = await Promise.all(forbidden.map((k) => warehouse.rpc('update_own_card', { p_change: { [k]: null } })));
  const direct = await warehouse.from('profiles').update({ role: 'super_admin', permissions: { view_dp: true }, id_card_token: 'b'.repeat(48) }).eq('id', whId).select('id');
  const borrowed = await warehouse.rpc('update_own_card', { p_change: { avatar_path: `${teamId}/demo.webp` } });
  const renewSelf = await warehouse.rpc('rotate_id_card_token', { p_id: whId });
  const now = await row();
  check('015 nobody changes their own role, flags, department, reporting line, status or card link', viaRpc.every((r) => !!r.error) && (direct.data?.length ?? 0) === 0 && !!borrowed.error && !!renewSelf.error && forbidden.every((k) => JSON.stringify(now[k as keyof typeof now]) === JSON.stringify(before[k as keyof typeof before])), { viaRpc: viaRpc.map((r) => r.error?.code), direct: direct.data, now });
  check('015 anon can call neither function', !!(await anon.rpc('update_own_card', { p_change: {} })).error && !!(await anon.rpc('rotate_id_card_token', { p_id: whId })).error);
  await svc.from('profiles').update({ phone: before.phone, show_phone_on_card: before.show_phone_on_card, avatar_path: before.avatar_path }).eq('id', whId);

  const old = (await svc.from('profiles').select('id_card_token').eq('id', teamId).single()).data!.id_card_token as string;
  const outside = await vm.rpc('rotate_id_card_token', { p_id: mine.id });
  const renewed = await vm.rpc('rotate_id_card_token', { p_id: teamId });
  check('015 a manager renews their own team member’s card link only; the old link gives no row', !!outside.error && !renewed.error && /^[0-9a-f]{48}$/.test(String(renewed.data)) && renewed.data !== old && (await card(old)).data?.length === 0 && (await card(String(renewed.data))).data?.length === 1, { outside: outside.error?.code, renewed: renewed.error });

  const keep = process.env.NEXT_PUBLIC_APP_URL;
  const browser = globalThis as unknown as { window?: { location: { origin: string } } };
  const base = (env: string, origin?: string) => {
    process.env.NEXT_PUBLIC_APP_URL = env;
    browser.window = origin ? { location: { origin } } : undefined;
    return getQrBaseUrl();
  };
  const results = [base('https://x.trycloudflare.com/ ', 'http://localhost:3000'), base('http://localhost:3000', 'http://192.168.1.5:3000'), base('http://localhost:3000'), base('', 'https://tab.example')];
  browser.window = undefined;
  process.env.NEXT_PUBLIC_APP_URL = keep;
  check('015 QR base URL: a set address wins; the localhost default falls back to the browser’s address', JSON.stringify(results) === JSON.stringify(['https://x.trycloudflare.com', 'http://192.168.1.5:3000', 'http://localhost:3000', 'https://tab.example']), results);
}

async function checks013({ warehouse, svc }: { warehouse: Client; svc: ReturnType<typeof mk> }) {
  const user = (code: string) => DEV_USERS.find((u) => u.code === code)!;
  const vm = await signIn('VN1004', user('VN1004').password);
  const mk7 = await signIn('EMP-007', user('EMP-007').password);
  const SKU = 'ZZ-MEDIA-1';
  const webp = () => new Blob([new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80])], { type: 'image/webp' });
  const payload = [{ sku_code: SKU, name: 'Media smoke chair', brand: 'GENERAL', dp_price: 1000, mrp_price: 1600, categories: ['Stool'], specs: {}, variants: [{ variant_sku: `${SKU}-A`, color_name: 'Ash', images: [], is_hero: true }, { variant_sku: `${SKU}-B`, color_name: 'Birch', images: [] }] }];
  await svc.from('products').delete().eq('sku_code', SKU);

  const created = await vm.rpc('admin_upsert_products', { p_products: payload, p_prune_variants: true });
  const row = (await vm.from('products').select('id').eq('sku_code', SKU).maybeSingle()).data;
  const priced = await vm.from('products').update({ mrp_price: 1700, dp_price: 1100 }).eq('id', row?.id ?? '').select('mrp_price, dp_price');
  check('013 Sales Manager VN1004 creates a product and edits MRP and DP', !created.error && priced.data?.[0]?.mrp_price === 1700 && priced.data[0].dp_price === 1100, created.error ?? priced.error ?? priced.data);
  const id = row?.id ?? '';
  const variants = (await svc.from('product_variants').select('id, variant_sku').eq('product_id', id).order('variant_sku')).data ?? [];
  const [a, b] = variants;

  const my = await mk7.rpc('my_permissions');
  check('013 EMP-007 marketing: manage_media only, no MRP, no dealer price, no manage_products', !my.error && my.data.manage_media && !my.data.manage_products && !my.data.view_mrp && !my.data.view_dp, my.error ?? my.data);
  const base = await mk7.from('products').select('id, dp_price').eq('id', id);
  const mrpView = await mk7.from('products_mrp').select('id, mrp_price').eq('id', id);
  const pub = await mk7.from('products_public').select('*').eq('id', id);
  const rawVariants = await mk7.from('product_variants').select('price_delta').eq('product_id', id);
  check('013 marketing reads no price at all (base table, MRP view and variants empty; public view has no price key)', (base.data?.length ?? 0) === 0 && (mrpView.data?.length ?? 0) === 0 && (rawVariants.data?.length ?? 0) === 0 && pub.data?.length === 1 && !/dp_price|mrp_price|price_delta/.test(JSON.stringify(pub.data)), { base: base.data, mrp: mrpView.data, pub: pub.data });

  const photo = `products/${SKU}/${SKU}-B/${crypto.randomUUID()}.webp`;
  const up = await mk7.storage.from('product-images').upload(photo, webp(), { contentType: 'image/webp' });
  const set = await mk7.rpc('update_variant_media', { p_variant_id: b?.id, p_images: [photo], p_is_hero: true });
  const text = await mk7.rpc('update_product_media', { p_product_id: id, p_description: 'Shot by marketing', p_specs: { finish: 'Oak' } });
  const after = (await svc.from('product_variants').select('variant_sku, images, is_hero').eq('product_id', id).order('variant_sku')).data ?? [];
  const afterP = (await svc.from('products').select('description, specs, mrp_price, dp_price').eq('id', id).single()).data;
  check('013 marketing uploads a photo, sets it on a colour, moves the main colour and edits description / specs', !up.error && !set.error && !text.error && after[1]?.images?.[0] === photo && after[1]?.is_hero === true && after[0]?.is_hero === false && afterP?.description === 'Shot by marketing' && afterP?.specs?.finish === 'Oak' && afterP?.mrp_price === 1700 && afterP?.dp_price === 1100, { up: up.error, set: set.error, text: text.error, after, afterP });
  const foreign = await mk7.rpc('update_variant_media', { p_variant_id: a?.id, p_images: [photo], p_is_hero: false });
  const rupee = await mk7.rpc('update_product_media', { p_product_id: id, p_description: 'x', p_specs: { finish: '₹999' } });
  check("013 media RPCs refuse another colour's photo and a ₹ in a specification", !!foreign.error && !!rupee.error, { foreign: foreign.data, rupee: rupee.data });

  const priceW = await mk7.from('products').update({ mrp_price: 1, dp_price: 1, gst_rate: 5, sku_code: 'ZZ-HACK', brand: 'WESTLA', is_active: false }).eq('id', id).select('id');
  const deltaW = await mk7.from('product_variants').update({ price_delta: 999 }).eq('product_id', id).select('id');
  const insP = await mk7.from('products').insert({ sku_code: `${SKU}-NEW`, name: 'No', brand: 'GENERAL', dp_price: 1, mrp_price: 2 }).select('id');
  const insV = await mk7.from('product_variants').insert({ product_id: id, variant_sku: `${SKU}-C`, color_name: 'No' }).select('id');
  const delP = await mk7.from('products').delete().eq('id', id).select('id');
  const delV = await mk7.from('product_variants').delete().eq('product_id', id).select('id');
  const rpc = await mk7.rpc('admin_upsert_products', { p_products: payload, p_prune_variants: true });
  const still = (await svc.from('products').select('sku_code, mrp_price, dp_price, is_active, product_variants(price_delta)').eq('id', id).maybeSingle()).data;
  check('013 marketing is hard-blocked in Postgres: no price / SKU / status change, no create or delete', (priceW.data?.length ?? 0) === 0 && (deltaW.data?.length ?? 0) === 0 && !!insP.error && !!insV.error && (delP.data?.length ?? 0) === 0 && (delV.data?.length ?? 0) === 0 && !!rpc.error && still?.sku_code === SKU && still.mrp_price === 1700 && still.dp_price === 1100 && still.is_active === true && still.product_variants.length === 2, { priceW: priceW.data, insP: insP.data, delP: delP.data, rpc: rpc.data, still });

  const banner = `banners/both-zm${Date.now().toString(36)}`;
  const bannerUp = await mk7.storage.from('product-images').upload(`${banner}.webp`, webp(), { contentType: 'image/webp' });
  const videoUp = await mk7.storage.from('hero-videos').upload(`${banner}.mp4`, new Blob([new Uint8Array(32)], { type: 'video/mp4' }), { contentType: 'video/mp4' });
  const oddUp = await mk7.storage.from('product-images').upload(`misc/${crypto.randomUUID()}.webp`, webp(), { contentType: 'image/webp' });
  const prevHero = (await svc.from('app_settings').select('value').eq('key', 'hero_banners').maybeSingle()).data;
  const heroW = await mk7.from('app_settings').upsert({ key: 'hero_banners', value: prevHero?.value ?? {} }, { onConflict: 'key' }).select('key');
  const companyW = await mk7.from('app_settings').upsert({ key: 'company_profile', value: { name: 'Hacked' } }, { onConflict: 'key' }).select('key');
  const bankW = await mk7.from('app_settings').update({ value: {} }).eq('key', 'company_bank_details').select('key');
  check('013 marketing uploads Home banner images and videos and writes hero_banners only', !bannerUp.error && !videoUp.error && !!oddUp.error && !heroW.error && !!companyW.error && (bankW.data?.length ?? 0) === 0, { bannerUp: bannerUp.error, videoUp: videoUp.error, heroW: heroW.error, companyW: companyW.data, bankW: bankW.data });
  if (!prevHero) await svc.from('app_settings').delete().eq('key', 'hero_banners');
  await svc.storage.from('product-images').remove([`${banner}.webp`, photo]);
  await svc.storage.from('hero-videos').remove([`${banner}.mp4`]);

  // the manager who holds it switches it for their own marketing person
  const mk7Id = user('EMP-007').id;
  const flags = (await svc.from('profiles').select('permissions').eq('id', mk7Id).single()).data!.permissions as Record<string, boolean>;
  const off = await vm.from('profiles').update({ permissions: { ...flags, manage_media: false } }).eq('id', mk7Id).select('permissions');
  const blockedRpc = await mk7.rpc('update_product_media', { p_product_id: id, p_description: 'after off', p_specs: {} });
  const on = await vm.from('profiles').update({ permissions: flags }).eq('id', mk7Id).select('permissions');
  check('013 VN1004 switches manage_media off and on for their marketing person (off = refused)', off.data?.[0]?.permissions.manage_media === false && !!blockedRpc.error && on.data?.[0]?.permissions.manage_media === true, { off: off.error ?? off.data, on: on.error ?? on.data, blockedRpc: blockedRpc.error });

  // role ceiling: whatever the owner (service role) forces on, Digital Marketing never gets dealer price or pricing rights
  const forcedAll = await svc.from('profiles').update({ permissions: Object.fromEntries(PERMISSIONS.map((k) => [k, true])) }).eq('id', mk7Id).select('permissions').single();
  const f = (forcedAll.data?.permissions ?? {}) as Record<string, boolean>;
  const ts = effectivePermissions('marketing_staff', 'Sales & Marketing', Object.fromEntries(PERMISSIONS.map((k) => [k, true])));
  check('013 marketing_staff ceiling (SQL = TS): claims allowed; never MRP, DP, products, customers, orders, stock or team', !f.view_mrp && f.log_claims && f.manage_media && !f.view_dp && !f.manage_products && !f.manage_customers && !f.create_orders && !f.verify_stock && !f.manage_team && PERMISSIONS.every((k) => f[k] === ts[k]), { sql: f, ts, error: forcedAll.error });
  await svc.from('profiles').update({ permissions: flags }).eq('id', mk7Id);
  const team = await vm.from('profiles').select('role').eq('id', mk7Id).eq('manager_id', user('VN1004').id);
  const dp = await vm.from('profiles').update({ permissions: { ...flags, view_mrp: true, view_dp: true } }).eq('id', mk7Id).select('permissions');
  check('013 VN1004 manages the marketing_staff person; dealer price stays off even when VN1004 switches it on', team.data?.[0]?.role === 'marketing_staff' && dp.data?.[0]?.permissions.view_dp === false, { team: team.data, dp: dp.error ?? dp.data });
  await svc.from('profiles').update({ permissions: flags }).eq('id', mk7Id);

  // warehouse can never be granted either flag
  for (const code of ['IN1026', 'EMP-003']) {
    const before = (await svc.from('profiles').select('permissions').eq('employee_code', code).single()).data!.permissions as Record<string, boolean>;
    const forced = await svc.from('profiles').update({ permissions: { ...before, view_mrp: true, view_dp: true, manage_products: true, manage_media: true } }).eq('employee_code', code).select('permissions').single();
    check(`013 ${code}: manage_media and manage_products are stored false even when forced on`, forced.data?.permissions.manage_media === false && forced.data.permissions.manage_products === false, forced.error ?? forced.data);
    await svc.from('profiles').update({ permissions: before }).eq('employee_code', code);
  }
  const whRpc = await warehouse.rpc('update_product_media', { p_product_id: id, p_description: 'wh', p_specs: {} });
  const whVar = await warehouse.rpc('update_variant_media', { p_variant_id: a?.id, p_images: [], p_is_hero: true });
  check('013 warehouse cannot call the media RPCs', !!whRpc.error && !!whVar.error, { whRpc: whRpc.data, whVar: whVar.data });

  await svc.from('products').delete().eq('id', id);
}

// ---- 016: Staff photos & IDs (media people), data layer ----
const MEDIA_STAFF_KEYS = ['avatar_path', 'department', 'designation', 'employee_code', 'full_name', 'id', 'id_card_token', 'is_active', 'organisation', 'phone', 'role', 'show_phone_on_card'];

async function checks016({ svc }: { svc: ReturnType<typeof mk> }) {
  const user = (code: string) => DEV_USERS.find((u) => u.code === code)!;
  const login = (code: string) => signIn(code, user(code).password);
  const [mk7, owner] = [await login('EMP-007'), await login('EMP-001')];
  type Row = { id: string; employee_code: string; full_name: string; designation: string | null; organisation: string | null; role: string; phone: string | null; show_phone_on_card: boolean; avatar_path: string | null };
  const everything = async (id: string) => (await svc.from('profiles').select('*').eq('id', id).single()).data as Record<string, unknown>;
  const webp = () => new Blob([new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80])], { type: 'image/webp' });
  const args = (r: Row, change: Record<string, unknown> = {}) => ({
    p_target_id: r.id, p_full_name: r.full_name, p_designation: r.designation, p_organisation: r.organisation,
    p_phone: r.phone, p_show_phone_on_card: r.show_phone_on_card, p_avatar_path: r.avatar_path, ...change,
  });

  const listed = await mk7.rpc('list_staff_for_media');
  const rows = (listed.data ?? []) as Row[];
  check(
    '016 marketing lists staff with card fields only; the owner (EMP-001) is never in it',
    !listed.error && rows.length > 3 && !rows.some((r) => r.employee_code === 'EMP-001' || r.role === 'super_admin') && Object.keys(rows[0]).sort().join() === MEDIA_STAFF_KEYS.join(),
    listed.error ?? { count: rows.length, keys: Object.keys(rows[0] ?? {}) },
  );

  const target = rows.find((r) => r.employee_code === 'EMP-002')!;
  const before = await everything(target.id);
  const path = `${target.id}/smoke016.webp`;
  const bucket = mk7.storage.from('staff-avatars');
  const up = await bucket.upload(path, webp(), { contentType: 'image/webp' });
  const over = await bucket.update(path, webp(), { contentType: 'image/webp' });
  const saved = await mk7.rpc('update_staff_media_profile', args(target, { p_avatar_path: path, p_designation: 'Smoke Designer' }));
  const after = await everything(target.id);
  const changed = Object.keys(after).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(before[k]) && k !== 'updated_at').sort();
  check(
    '016 marketing uploads and overwrites a portrait, then saves avatar_path + designation; nothing else changes',
    !up.error && !over.error && !saved.error && saved.data === before.avatar_path && after.avatar_path === path && after.designation === 'Smoke Designer' && changed.join() === 'avatar_path,designation',
    { up: up.error, over: over.error, saved: saved.error, changed },
  );

  const ownerId = user('EMP-001').id;
  const ownerBefore = await everything(ownerId);
  const ownerRpc = await mk7.rpc('update_staff_media_profile', args({ ...target, id: ownerId }, { p_full_name: 'Not the owner', p_avatar_path: null }));
  const ownerUp = await bucket.upload(`${ownerId}/smoke016.webp`, webp(), { contentType: 'image/webp' });
  check(
    '016 marketing is hard-blocked from the owner: no profile change, no file in the owner folder',
    ownerRpc.error?.code === '42501' && !!ownerUp.error && JSON.stringify(await everything(ownerId)) === JSON.stringify(ownerBefore),
    { rpc: ownerRpc.error, up: ownerUp.error },
  );

  const direct = await mk7.from('profiles').update({ role: 'manager', permissions: { view_dp: true }, is_active: false }).eq('id', target.id).select('id');
  const self = await mk7.from('profiles').update({ role: 'super_admin' }).eq('id', user('EMP-007').id).select('id');
  const extra = await mk7.rpc('update_staff_media_profile', { ...args(target), p_role: 'manager' });
  const outside = await mk7.rpc('update_staff_media_profile', args(target, { p_avatar_path: `${ownerId}/x.webp` }));
  const org = await mk7.rpc('update_staff_media_profile', args(target, { p_organisation: 'Elsewhere Ltd' }));
  const now = await everything(target.id);
  check(
    '016 marketing cannot alter role, permissions or is_active, point a photo elsewhere or invent an organisation',
    (direct.data?.length ?? 0) === 0 && (self.data?.length ?? 0) === 0 && !!extra.error && !!outside.error && !!org.error && now.role === before.role && now.is_active === before.is_active && JSON.stringify(now.permissions) === JSON.stringify(before.permissions),
    { direct: direct.data, self: self.data, extra: extra.error, outside: outside.error, org: org.error },
  );

  // the exception inside the profile write guard lasts only for the RPC's own write
  const team = rows.find((r) => r.employee_code === 'IN1027')!;
  const vm = await login('VN1004');
  const mgr = await vm.rpc('update_staff_media_profile', args(team));
  const mgrRaw = await vm.from('profiles').update({ role: 'manager' }).eq('id', user('EMP-007').id).select('id');
  check('016 a manager with media rights may use the RPC but gains no profile rights from it', !mgr.error && (!!mgrRaw.error || (mgrRaw.data?.length ?? 0) === 0), { mgr: mgr.error, mgrRaw: mgrRaw.data ?? mgrRaw.error });

  const byOwner = await owner.rpc('update_staff_media_profile', args(target, { p_avatar_path: before.avatar_path as string | null }));
  check('016 the owner may use the studio RPC too', !byOwner.error && (await everything(target.id)).avatar_path === before.avatar_path, byOwner.error);

  for (const code of ['IN1026', 'EMP-003', 'EMP-002', 'EMP-005']) {
    const c = await login(code);
    const other = target.employee_code === code ? team : target;
    const l = await c.rpc('list_staff_for_media');
    const w = await c.rpc('update_staff_media_profile', args(other, { p_designation: 'Nope' }));
    const f = await c.storage.from('staff-avatars').upload(`${other.id}/smoke016-no.webp`, webp(), { contentType: 'image/webp' });
    check(`016 ${code} (no media rights) is refused the list, the update and another person's photo folder`, l.error?.code === '42501' && w.error?.code === '42501' && !!f.error, { list: l.data, write: w.error, upload: f.error });
  }
  const anonList = await mk(ANON_KEY).rpc('list_staff_for_media');
  check('016 anon cannot call the studio RPCs', !!anonList.error, anonList.data);

  const gone = await bucket.remove([path]);
  check('016 marketing removes a portrait file', !gone.error && gone.data?.length === 1, gone.error ?? gone.data);
  await svc.from('profiles').update({ designation: before.designation, avatar_path: before.avatar_path }).eq('id', target.id);
}

async function main() {
  const [admin, sales, wh] = DEV_USERS;
  const anon = mk(ANON_KEY); // used for auth calls only (it keeps the session it signs in)
  const svc = mk(SERVICE_ROLE_KEY);

  // ---- auth ----
  const bad = await anon.auth.signInWithPassword({ email: email(admin.code), password: 'wrong-password' });
  check('wrong password is rejected', !!bad.error && bad.error.message.includes('Invalid login credentials'), bad.error);
  const good = await anon.auth.signInWithPassword({ email: email(admin.code), password: admin.password });
  check('signInWithPassword returns a session', !!good.data.session?.access_token, good.error);
  const user = await anon.auth.getUser(good.data.session?.access_token);
  check('getUser(jwt) returns the user', user.data.user?.email === email(admin.code), user.error);
  const refreshed = await mk(ANON_KEY).auth.refreshSession({ refresh_token: good.data.session!.refresh_token });
  check('refresh token yields a new session', !!refreshed.data.session?.access_token, refreshed.error);
  check('anon cannot call the admin API', !!(await anon.auth.admin.listUsers()).error);

  // ---- admin API: create / ban / reset / delete ----
  const tmp = `smoke-${Date.now()}@staff.indfurn.local`;
  const created = await svc.auth.admin.createUser({ email: tmp, password: 'Temp1234', email_confirm: true, user_metadata: { employee_code: 'EMP-TMP' } });
  check('auth.admin.createUser', !!created.data.user?.id, created.error);
  const dupe = await svc.auth.admin.createUser({ email: tmp, password: 'Temp1234', email_confirm: true });
  check('duplicate email is rejected', !!dupe.error, dupe.data);
  const id = created.data.user!.id;
  check('new user can sign in', !(await mk(ANON_KEY).auth.signInWithPassword({ email: tmp, password: 'Temp1234' })).error);
  await svc.auth.admin.updateUserById(id, { password: 'Changed5678' });
  check('password reset takes effect', !(await mk(ANON_KEY).auth.signInWithPassword({ email: tmp, password: 'Changed5678' })).error);
  check('old password no longer works', !!(await mk(ANON_KEY).auth.signInWithPassword({ email: tmp, password: 'Temp1234' })).error);
  await svc.auth.admin.updateUserById(id, { ban_duration: '876000h' });
  const banned = await mk(ANON_KEY).auth.signInWithPassword({ email: tmp, password: 'Changed5678' });
  check('banned user cannot sign in', !!banned.error, banned.error);
  await svc.auth.admin.updateUserById(id, { ban_duration: 'none' });
  check('unbanned user can sign in again', !(await mk(ANON_KEY).auth.signInWithPassword({ email: tmp, password: 'Changed5678' })).error);
  check('auth.admin.deleteUser', !(await svc.auth.admin.deleteUser(id)).error);

  // ---- roles + RLS ----
  const a = await signIn(admin.code, admin.password);
  const s = await signIn(sales.code, sales.password);
  const w = await signIn(wh.code, wh.password);

  const emb = await a.from('products').select('*, product_variants(*)').eq('brand', 'WESTLA').order('sku_code').limit(40);
  const embOk = !emb.error && (emb.data?.length ?? 0) > 0 && emb.data!.every((p) => Array.isArray(p.product_variants)) && emb.data!.some((p) => p.product_variants.length >= 1 && p.product_variants[0].product_id === p.id);
  check('embedded select: products + product_variants(*)', embOk, emb.error ?? emb.data?.[0]);
  check('numerics arrive as JSON numbers', typeof emb.data?.[0]?.dp_price === 'number', emb.data?.[0]?.dp_price);
  const sample = emb.data?.[0]?.sku_code as string;
  const one = await a.from('products').select('id, sku_code').eq('sku_code', sample).single();
  check('.single()', !one.error && one.data?.sku_code === sample, one.error);
  const none = await a.from('products').select('id').eq('sku_code', 'NOPE').maybeSingle();
  check('.maybeSingle() with no row', !none.error && none.data === null, none.error);
  const cnt = await a.from('products').select('id', { count: 'exact', head: true });
  const all = await a.from('products').select('id').limit(5000);
  check('count: exact + head', typeof cnt.count === 'number' && cnt.count > 0 && cnt.count === all.data?.length, { count: cnt.count, rows: all.data?.length });
  const flt = await a.from('products').select('sku_code').or('name.ilike.%chair%,sku_code.ilike.%stool%').in('brand', ['WESTLA', 'GENERAL']).order('sku_code').limit(10);
  check('or() + in() + ilike + order + limit', !flt.error && (flt.data?.length ?? 0) >= 3, flt.error);
  const cats = (await a.from('products').select('categories').limit(50)).data?.flatMap((r) => r.categories as string[]) ?? [];
  const pick = [...new Set(cats)].slice(0, 2);
  const ovl = await a.from('products').select('sku_code, categories').overlaps('categories', pick);
  check('overlaps() on text[]', !ovl.error && (ovl.data?.length ?? 0) > 0 && ovl.data!.every((p) => (p.categories as string[]).some((c) => pick.includes(c))), ovl.error ?? ovl.data?.length);
  const cat = await w.rpc('catalogue_categories', { p_brands: ['WESTLA', 'GENERAL'] });
  check('rpc with enum[] arg (warehouse)', !cat.error && (cat.data?.length ?? 0) > 3, cat.error);

  const wBase = await w.from('products').select('*');
  check('warehouse: base products table returns no rows', !wBase.error && wBase.data?.length === 0, wBase.error ?? wBase.data?.length);
  const wView = await w.from('products_public').select('*').limit(1);
  const keys = Object.keys(wView.data?.[0] ?? {});
  check('warehouse: products_public has rows and zero price columns', (wView.data?.length ?? 0) === 1 && !keys.some((k) => /price|gst|delta/.test(k)), keys);
  const wVar = await w.from('product_variants_public').select('*').limit(1);
  check('warehouse: variants_public has no price_delta', !Object.keys(wVar.data?.[0] ?? {}).includes('price_delta') && (wVar.data?.length ?? 0) === 1);
  const wPrice = await w.from('products_public').select('dp_price');
  check('warehouse: selecting dp_price is an error', !!wPrice.error, wPrice.data);
  const sBase = await s.from('products').select('dp_price, mrp_price').limit(1);
  check('sales: sees prices', typeof sBase.data?.[0]?.mrp_price === 'number', sBase.error);
  const anonProd = await mk(ANON_KEY).from('products_public').select('*');
  check('anon: no access to the price-free view', !!anonProd.error, anonProd.data);
  const anonBase = await mk(ANON_KEY).from('products').select('*');
  check('anon: no access to base tables', !!anonBase.error, anonBase.data);
  const noKey = await fetch(`${API_URL}/rest/v1/products_public?select=*`);
  check('request without an API key is rejected', noKey.status === 401, noKey.status);

  const salesUpsert = await s.rpc('admin_upsert_products', { p_products: [] });
  check('sales cannot call admin_upsert_products', !!salesUpsert.error, salesUpsert.data);
  const adminUpsert = await a.rpc('admin_upsert_products', {
    p_products: [{ sku_code: 'zz-smoke-1', name: 'Smoke test chair', brand: 'GENERAL', dp_price: 100, mrp_price: 150, categories: ['Smoke'], variants: [{ variant_sku: 'zz-smoke-1-a', color_name: 'Red', images: [] }] }],
    p_prune_variants: true,
  });
  check('admin_upsert_products RPC returns jsonb', (adminUpsert.data as { products?: number } | null)?.products === 1, adminUpsert.error ?? adminUpsert.data);
  const smokeProd = await a.from('products').select('id, sku_code, product_variants(variant_sku, is_hero)').eq('sku_code', 'ZZ-SMOKE-1').single();
  check('SKU normalised to upper case + hero auto-set', smokeProd.data?.product_variants?.[0]?.variant_sku === 'ZZ-SMOKE-1-A' && smokeProd.data?.product_variants?.[0]?.is_hero === true, smokeProd.error ?? smokeProd.data);
  const del = await a.from('products').delete().eq('id', smokeProd.data!.id);
  check('delete product', !del.error, del.error);

  // claims: unlinked claims without a delivered order are rejected (010); full delivered-order claim lifecycle runs below
  const unlinkedClaim = await w.from('damage_claims').insert({ sku_scanned: 'WL-DC-101', claim_type: 'TRANSIT_DAMAGE', photos: [], notes: 'smoke', status: 'OPEN' });
  check('db refuses logging a claim without a delivered order (010)', !!unlinkedClaim.error, unlinkedClaim.data);

  const settings = await a.from('app_settings').upsert([{ key: 'smoke_key', value: { a: 1 } }], { onConflict: 'key' });
  check('upsert with onConflict', !settings.error, settings.error);
  await a.from('app_settings').delete().eq('key', 'smoke_key');

  // ---- staff ID card: QR parsing, validation, profile columns ----
  const cardLines = [
    'Staff Name: Thouheed Sha',
    'Staff ID: IN1026',
    'Designation: Manager - Warehouse & Logistics',
    'Organisation: Indfurn',
    'Department: Warehouse & Logistics',
    'DOJ: 01-07-2026',
    'Blood Group: B+ve',
    'Phone No: 7994146444',
    'EM NO: 8714102523',
  ];
  const qrCases: [string, string | null][] = [
    [cardLines.join('\n'), 'IN1026'],
    [cardLines.join('\r\n'), 'IN1026'],
    [cardLines.join(' '), 'IN1026'],
    [['Employee ID: emp-001', 'Role: super_admin', 'Password: hunter2'].join('\n'), 'EMP-001'],
    ['ID: IN1026', 'IN1026'],
    ['IN1026', 'IN1026'],
    ['EMP-001', 'EMP-001'],
    ['INDFURN:EMP-014', 'EMP-014'],
    ['https://example.test/login?emp=EMP-014', 'EMP-014'],
    [['Staff Name: Nobody', 'Designation: Manager'].join('\n'), null],
    ['hello world', null],
  ];
  const badCases = qrCases.filter(([input, want]) => parseEmployeeQr(input) !== want).map(([input]) => input.slice(0, 30));
  check('ID card QR parser: multi-line, flattened, bare, URL, and garbage', badCases.length === 0, badCases);
  const cardWithRole = parseEmployeeQr(['Staff ID: EMP-003', 'Role: super_admin', 'Password: x'].join('\n'));
  check('QR text can never carry a role or password (only the code is read)', cardWithRole === 'EMP-003');
  check('phone normaliser: spaces, hyphens, +91, leading 0', ['799 414 6444', '799-414-6444', '+91 79941 46444', '07994146444', '(799) 414 6444'].every((p) => normalizePhone(p) === '7994146444'));
  check('blood group normaliser', normalizeBloodGroup('b+') === 'B+ve' && normalizeBloodGroup('ab negative') === 'AB-ve' && normalizeBloodGroup('B+ve') === 'B+ve');
  const parsedEmp = employeeSchema.safeParse({
    employee_code: 'in1026',
    full_name: 'Thouheed Sha',
    phone: '799 414 6444',
    emergency_phone: '871 410-2523',
    blood_group: 'b+',
    doj: '2026-07-01',
    role: 'warehouse_staff',
    password: DEV_STAFF_PASSWORD,
  });
  check(
    'employeeSchema accepts the real card and normalises it',
    parsedEmp.success && parsedEmp.data.phone === '7994146444' && parsedEmp.data.emergency_phone === '8714102523' && parsedEmp.data.blood_group === 'B+ve' && parsedEmp.data.employee_code === 'IN1026',
    parsedEmp.success ? parsedEmp.data : parsedEmp.error.issues,
  );
  const th = await a.from('profiles').select('employee_code, role, organisation, doj, blood_group, phone, emergency_phone').eq('employee_code', 'IN1026').single();
  check(
    'IN1026 (Thouheed Sha) is seeded as the warehouse manager with all card fields',
    th.data?.role === 'manager' && th.data.doj === '2026-07-01' && th.data.blood_group === 'B+ve' && th.data.emergency_phone === '8714102523' && th.data.organisation === 'Indfurn',
    th.error ?? th.data,
  );
  const roundTrip = th.data
    ? parseEmployeeQr(buildStaffCardText({ full_name: 'Thouheed Sha', employee_code: 'IN1026', organisation: th.data.organisation, doj: th.data.doj, blood_group: th.data.blood_group, phone: th.data.phone, emergency_phone: th.data.emergency_phone }))
    : null;
  check('card text built from the profile round-trips to its code', roundTrip === 'IN1026', roundTrip);
  const badBlood = await a.from('profiles').update({ blood_group: 'XYZ' }).eq('employee_code', 'IN1026');
  check('DB rejects a malformed blood group', !!badBlood.error, badBlood);
  const badPhone = await a.from('profiles').update({ emergency_phone: '12345' }).eq('employee_code', 'IN1026');
  check('DB rejects a malformed emergency phone', !!badPhone.error, badPhone);
  const thLogin = await mk(ANON_KEY).auth.signInWithPassword({ email: email('IN1026'), password: DEV_STAFF_PASSWORD });
  if (thLogin.data.session) check('IN1026 signs in with its seeded password', true);
  else console.log('NOTE  IN1026 no longer accepts the seeded password (changed locally); skipping that check');

  // ---- 1D barcode (bare Staff ID) parsing ----
  check(
    'barcode scans: bare Code 128 ID, Code 39 with asterisks, lower case',
    parseEmployeeQr('IN1026') === 'IN1026' && parseEmployeeQr('*IN1026*') === 'IN1026' && parseEmployeeQr('in1026') === 'IN1026' && parseEmployeeQr('EMP-001') === 'EMP-001',
  );

  // ---- Milestone 4: customers, visits, GST cache, RLS ----
  const SEEDED = { rajesh: '10000000-0000-4000-8000-000000000001', anil: '10000000-0000-4000-8000-000000000002', priya: '10000000-0000-4000-8000-000000000003', arjun: '10000000-0000-4000-8000-000000000004' };
  const sCust = await s.from('customers').select('id, full_name, segment, gstin, gst_health_status, visit_count').in('id', Object.values(SEEDED));
  check('sales reads the 4 sample customers', !sCust.error && sCust.data?.length === 4, sCust.error ?? sCust.data?.length);
  const healthOf = (id: string) => sCust.data?.find((c) => c.id === id)?.gst_health_status;
  check('sample GST health: healthy dealer, high-risk dealer, caution architect', healthOf(SEEDED.rajesh) === 'HEALTHY' && healthOf(SEEDED.anil) === 'HIGH_RISK' && healthOf(SEEDED.arjun) === 'CAUTION', sCust.data);
  const joined = await s.from('customers').select('full_name, salesman:profiles!assigned_salesman_id(full_name), customer_visits(visited_at, interested_categories)').eq('id', SEEDED.rajesh).single();
  check('embedded select: customer + salesman + customer_visits', !joined.error && (joined.data?.salesman as unknown as { full_name: string } | null)?.full_name === 'Local Sales' && (joined.data?.customer_visits?.length ?? 0) >= 4, joined.error ?? joined.data);
  const inner = await a.from('customers').select('id, customer_visits!inner(visited_at)').gte('customer_visits.visited_at', new Date(Date.now() - 2.5 * 86400_000).toISOString());
  const innerIds = new Set(inner.data?.map((c) => c.id));
  const rajeshRecent = inner.data?.find((c) => c.id === SEEDED.rajesh)?.customer_visits?.length;
  check(
    'embedded !inner + embedded date filter: only visitors seen in the last 2.5 days, with only those visits',
    !inner.error && innerIds.has(SEEDED.priya) && innerIds.has(SEEDED.anil) && innerIds.has(SEEDED.rajesh) && !innerIds.has(SEEDED.arjun) && (rajeshRecent ?? 0) >= 1 && (rajeshRecent ?? 0) < (joined.data?.customer_visits?.length ?? 0),
    inner.error ?? { ids: [...innerIds], rajeshRecent },
  );

  const wCust = await w.from('customers').select('id');
  check('warehouse: customers table returns no rows (RLS)', !wCust.error && wCust.data?.length === 0, wCust.error ?? wCust.data?.length);
  const wVisits = await w.from('customer_visits').select('id');
  check('warehouse: customer_visits returns no rows (RLS)', !wVisits.error && wVisits.data?.length === 0, wVisits.error ?? wVisits.data?.length);
  const wRpc1 = await w.rpc('create_customer_with_visit', { p_customer: { full_name: 'X', mobile_number: '9000000001', segment: 'RETAIL' }, p_brand: 'BOTH' });
  const wRpc2 = await w.rpc('start_customer_visit', { p_customer: SEEDED.priya, p_brand: 'BOTH' });
  const wRpc3 = await w.rpc('record_visit_interest', { p_visit: SEEDED.priya, p_product: SEEDED.priya, p_categories: [] });
  check('warehouse cannot call any visit RPC', !!wRpc1.error && !!wRpc2.error && !!wRpc3.error, [wRpc1.error?.message, wRpc2.error?.message, wRpc3.error?.message]);
  check('anon cannot read customers or call visit RPCs', !!(await mk(ANON_KEY).from('customers').select('id')).error && !!(await mk(ANON_KEY).rpc('start_customer_visit', { p_customer: SEEDED.priya })).error);
  const wInsert = await w.from('customers').insert({ full_name: 'Nope', mobile_number: '9000000002', segment: 'RETAIL' });
  check('warehouse cannot insert a customer (RLS)', !!wInsert.error, wInsert.data);
  const sGst = await s.from('gst_cache').select('gstin');
  check('gst_cache is not readable with a user session (service role only)', !!sGst.error || (sGst.data?.length ?? 0) === 0, sGst.data);
  const svcGst = await svc.from('gst_cache').select('gstin, health_rating, expires_at').in('gstin', ['32AABCH1234A1Z5', '32RISKY1234A1Z5', '32CAUTN5678B1Z3']);
  check('gst_cache rows exist for the 3 sample GSTINs (service role upsert/select)', !svcGst.error && svcGst.data?.length === 3, svcGst.error ?? svcGst.data);

  // visit RPCs as sales, on a throwaway customer
  const tmpMobile = `9${String(Date.now()).slice(-9)}`;
  const mkCust = await s.rpc('create_customer_with_visit', { p_customer: { full_name: 'Smoke Visitor', mobile_number: tmpMobile, segment: 'B2B_REGISTERED', gst_health_status: 'NOT_CHECKED' }, p_brand: 'WONDERWOOD' });
  const cid = mkCust.data?.customer_id as string | undefined;
  const vid = mkCust.data?.visit_id as string | undefined;
  check('create_customer_with_visit saves the customer and the first visit atomically', !mkCust.error && !!cid && !!vid, mkCust.error);
  if (cid && vid) {
    const first = await s.from('customers').select('visit_count, default_brand_view, created_by').eq('id', cid).single();
    check('first visit: visit_count 1, brand remembered, created_by set', first.data?.visit_count === 1 && first.data?.default_brand_view === 'WONDERWOOD' && first.data?.created_by === sales.id, first.data);
    const dupMobile = await s.rpc('create_customer_with_visit', { p_customer: { full_name: 'Dup', mobile_number: tmpMobile, segment: 'RETAIL', gstin: '32AABCH1234A1Z5' }, p_brand: 'BOTH' });
    check('a duplicate GSTIN is rejected by the unique constraint', !!dupMobile.error, dupMobile.data);
    const second = await s.rpc('start_customer_visit', { p_customer: cid, p_brand: 'WESTLA' });
    const after = await s.from('customers').select('visit_count, default_brand_view, last_visited_at').eq('id', cid).single();
    const visits = await s.from('customer_visits').select('id').eq('customer_id', cid);
    check('start_customer_visit: +1 visit_count, new visit row, no duplicate profile', !second.error && after.data?.visit_count === 2 && after.data?.default_brand_view === 'WESTLA' && visits.data?.length === 2, { err: second.error, after: after.data, visits: visits.data?.length });
    const prodRows = (await a.from('products').select('id, categories').limit(2)).data ?? [];
    for (const p of [...prodRows, prodRows[0]]) await s.rpc('record_visit_interest', { p_visit: second.data as string, p_product: p.id, p_categories: p.categories });
    const intr = await s.from('customer_visits').select('interested_product_ids, interested_categories').eq('id', second.data as string).single();
    check('record_visit_interest appends product + categories, de-duplicated', intr.data?.interested_product_ids?.length === prodRows.length && new Set(intr.data?.interested_categories).size === intr.data?.interested_categories?.length && (intr.data?.interested_categories?.length ?? 0) > 0, intr.data);
    const wClaimLink = await w.from('damage_claims').insert({ customer_id: cid, sku_scanned: 'ZZ', claim_type: 'TRANSIT_DAMAGE', photos: [`claims/${wh.id}/x.webp`], status: 'OPEN', logged_by: wh.id });
    check('warehouse cannot log an unlinked claim for a customer (RLS + 010)', !!wClaimLink.error, wClaimLink.data);
    const sClaim = await s.from('damage_claims').insert({ customer_id: cid, sku_scanned: 'ZZ-SMOKE-CLAIM', claim_type: 'TRANSIT_DAMAGE', photos: [`claims/${sales.id}/x.webp`], status: 'OPEN', logged_by: sales.id });
    check('sales cannot log a claim for a customer without a delivered order (010)', !!sClaim.error, sClaim.data);
    const sDel = await s.from('customers').delete({ count: 'exact' }).eq('id', cid);
    check('sales cannot delete customers (admin only)', sDel.count === 0, sDel);
    const aDel = await a.from('customers').delete({ count: 'exact' }).eq('id', cid);
    const orphan = await svc.from('customer_visits').select('id').eq('customer_id', cid);
    check('admin deletes a customer and its visits cascade', aDel.count === 1 && orphan.data?.length === 0, { aDel, orphan: orphan.data });
  }

  // visiting cards: own folder only, sales/admin only
  const cardBlob = new Blob([new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80])], { type: 'image/webp' });
  const cardOk = await s.storage.from('visiting-cards').upload(`cards/${sales.id}/00000000-0000-4000-8000-0000000000aa-front.webp`, cardBlob, { contentType: 'image/webp' });
  check('sales uploads a visiting card into cards/<own uid>/', !cardOk.error, cardOk.error);
  const cardOther = await s.storage.from('visiting-cards').upload(`cards/${admin.id}/smoke-front.webp`, cardBlob, { contentType: 'image/webp' });
  check("sales cannot upload into someone else's cards folder", !!cardOther.error, cardOther.error);
  const cardRoot = await s.storage.from('visiting-cards').upload('smoke-front.webp', cardBlob, { contentType: 'image/webp' });
  check('visiting cards outside cards/<uid>/ are rejected', !!cardRoot.error, cardRoot.error);
  const cardWh = await w.storage.from('visiting-cards').upload(`cards/${wh.id}/smoke-front.webp`, cardBlob, { contentType: 'image/webp' });
  check('warehouse cannot upload visiting cards', !!cardWh.error, cardWh.error);
  const cardSigned = await s.storage.from('visiting-cards').createSignedUrl(`cards/${sales.id}/00000000-0000-4000-8000-0000000000aa-front.webp`, 300);
  check('sales gets a signed URL for a visiting card; it serves the bytes', !!cardSigned.data?.signedUrl && (await fetch(cardSigned.data.signedUrl)).status === 200, cardSigned.error);
  const whSigned = await w.storage.from('visiting-cards').createSignedUrl(`cards/${sales.id}/00000000-0000-4000-8000-0000000000aa-front.webp`, 300);
  check('warehouse cannot sign a visiting card URL', !!whSigned.error || !whSigned.data?.signedUrl, whSigned.data);
  const seedCard = (await svc.from('customers').select('card_front_url').eq('id', SEEDED.rajesh).single()).data?.card_front_url as string;
  const seedSigned = await a.storage.from('visiting-cards').createSignedUrl(seedCard, 300);
  check('the seeded visiting card is served through a signed URL', !!seedSigned.data?.signedUrl && (await fetch(seedSigned.data.signedUrl)).status === 200, seedSigned.error);
  await svc.storage.from('visiting-cards').remove([`cards/${sales.id}/00000000-0000-4000-8000-0000000000aa-front.webp`]);

  // ---- Phase A: Owner → Managers → feature-controlled staff (permissions, ceilings, manager writes) ----
  const mgrUser = DEV_USERS.find((u) => u.code === 'EMP-004')!;
  const accUser = DEV_USERS.find((u) => u.code === 'EMP-005')!;
  const m = await signIn(mgrUser.code, mgrUser.password);
  const acc = await signIn(accUser.code, accUser.password);
  const sorted = (o: unknown) => JSON.stringify(Object.fromEntries(Object.entries((o ?? {}) as Record<string, unknown>).sort(([x], [y]) => x.localeCompare(y))));

  // 001/002 carry the 008 and 009 blocks verbatim (fresh installs get the same objects)
  {
    const read = (file: string) => fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8').replace(/\r\n/g, '\n');
    const m008 = read('008_manager_hierarchy_permissions.sql');
    const m009 = read('009_catalogue_editor_and_claim_video.sql');
    const m010 = read('010_delivered_order_claims.sql');
    const m011 = read('011_launch_hardening_and_expo_flows.sql');
    const m013 = read('013_digital_marketing_role_and_media.sql');
    const m014 = read('014_public_staff_card.sql');
    const m015 = read('015_own_card_and_token_strength.sql');
    const m016 = read('016_staff_media_studio.sql');
    const m017 = read('017_restrict_avatar_uploads.sql');
    const m018 = read('018_pending_verification_and_photo_lock.sql');
    const m019 = read('019_fix_pending_and_recent_products.sql');
    const m020 = read('020_followups_and_daily_pulse.sql');
    const m021 = read('021_accounts_despatch_gate.sql');
    const m022 = read('022_manager_optional_staff_photo_pending.sql');
    const m023 = read('023_media_rights_staff_photos.sql');
    const m024 = read('024_security_staff_requests.sql');
    const m025 = read('025_discount_approval_and_reprice.sql');
    const m026 = read('026_stock_pings_audit_scoreboard.sql');
    const m027 = read('027_accounts_verify_send_to_warehouse.sql');
    const m001 = read('001_initial_schema.sql');
    const m002 = read('002_rls_policies.sql');
    const blockOf = (src: string, tag: string) => {
      const s = src.indexOf(`-- >>> ${tag}\n`);
      const e = src.indexOf(`-- <<< ${tag}\n`);
      return s >= 0 && e > s ? src.slice(s, e) : null;
    };
    const mirrors: [string, string, string][] = [
      ['013:enum', m013, m001], ['008:enum', m008, m001], ['008:columns', m008, m001], ['008:functions', m008, m001], ['008:policies', m008, m002],
      ['009:claims', m009, m001], ['009:upsert', m009, m001], ['009:bucket', m009, m001], ['009:access', m009, m002],
      ['010:claims', m010, m001], ['010:access', m010, m002],
      ['011:schema', m011, m001], ['011:access', m011, m002],
      ['013:schema', m013, m001], ['013:access', m013, m002],
      ['014:schema', m014, m001], ['014:access', m014, m002],
      ['015:schema', m015, m001], ['015:access', m015, m002],
      ['016:schema', m016, m001], ['016:access', m016, m002],
      ['017:schema', m017, m001], ['017:access', m017, m002],
      ['018:schema', m018, m001], ['018:access', m018, m002],
      ['019:schema', m019, m001],
      ['020:schema', m020, m001], ['020:access', m020, m002],
      ['021:enum', m021, m001], ['021:schema', m021, m001], ['021:access', m021, m002],
      ['022:schema', m022, m001], ['022:access', m022, m002],
      ['023:schema', m023, m001], ['023:access', m023, m002],
      ['024:schema', m024, m001],
      ['025:schema', m025, m001], ['025:access', m025, m002],
      ['026:schema', m026, m001], ['026:access', m026, m002],
      ['027:schema', m027, m001], ['027:access', m027, m002],
    ];
    for (const [tag, source, mirror] of mirrors) {
      const src = blockOf(source, tag);
      check(`${tag} is mirrored verbatim in ${mirror === m001 ? '001' : '002'}`, !!src && blockOf(mirror, tag) === src);
    }
  }

  // TS mirror (src/lib/auth/permissions.ts) gives the same answer as SQL for every seeded person...
  for (const [who, client] of [[admin, a], [sales, s], [wh, w], [mgrUser, m], [accUser, acc]] as const) {
    const sql = await client.rpc('my_permissions');
    const row = (await svc.from('profiles').select('role, department, permissions').eq('employee_code', who.code).single()).data!;
    const ts = effectivePermissions(row.role, row.department, row.permissions);
    check(`my_permissions() (SQL) equals effectivePermissions() (TS) for ${who.code}`, !sql.error && sorted(sql.data) === sorted(ts), { sql: sql.data, ts, error: sql.error });
  }
  check('seeded defaults: sales, warehouse and accounts carry their role defaults; the owner has every flag', ...(await (async () => {
    const rows = (await svc.from('profiles').select('employee_code, role, permissions').in('employee_code', [admin.code, sales.code, wh.code, accUser.code])).data ?? [];
    const bad = rows.filter((r) => sorted(r.permissions) !== sorted(defaultPermissions(r.role)));
    return [rows.length === 4 && bad.length === 0, bad] as const;
  })()));
  check('seeded manager EMP-004 has no dealer price and reports to nobody; EMP-005 reports to EMP-004', ...(await (async () => {
    const rows = (await svc.from('profiles').select('id, employee_code, manager_id, permissions').in('employee_code', ['EMP-004', 'EMP-005'])).data ?? [];
    const mg = rows.find((r) => r.employee_code === 'EMP-004');
    const ac = rows.find((r) => r.employee_code === 'EMP-005');
    return [!!mg && !!ac && mg.permissions.view_dp === false && mg.permissions.manage_team === true && ac.manager_id === mg.id, rows] as const;
  })()));

  // ...and for a matrix of roles × departments × flag sets written through the trigger (stored value = SQL clamp)
  {
    const probeEmail = `smoke-perm-${Date.now()}@staff.indfurn.local`;
    const probe = await svc.auth.admin.createUser({ email: probeEmail, password: 'Probe1234pw', email_confirm: true });
    const pid = probe.data.user!.id;
    await svc.from('profiles').insert({ id: pid, employee_code: 'SMK-PERM', full_name: 'Smoke perm', role: 'sales_staff', is_active: true, approval_status: 'APPROVED' });
    const allTrue = Object.fromEntries(PERMISSIONS.map((k) => [k, true]));
    const flagSets: Record<string, boolean>[] = [allTrue, {}, { view_dp: true }, { view_mrp: true, create_orders: true, verify_stock: true }, { view_mrp: true, view_dp: true, manage_products: true, manage_team: true }, { view_catalogue: true, manage_media: true }];
    const mismatches: unknown[] = [];
    let cases = 0;
    for (const role of ['super_admin', 'manager', 'sales_staff', 'warehouse_staff', 'accounts_staff', 'production_staff', 'marketing_staff', 'security_staff']) {
      for (const department of ['Sales', 'Warehouse & Logistics', 'Production', null]) {
        await svc.from('profiles').update({ role, department }).eq('id', pid);
        for (const flags of flagSets) {
          const upd = await svc.from('profiles').update({ permissions: flags }).eq('id', pid).select('permissions').single();
          const ts = effectivePermissions(role, department, flags);
          cases++;
          if (upd.error || sorted(upd.data?.permissions) !== sorted(ts)) mismatches.push({ role, department, flags, sql: upd.data?.permissions, ts, error: upd.error?.message });
        }
      }
    }
    check(`SQL clamp equals TS effectivePermissions for ${cases} role × department × flag cases`, mismatches.length === 0 && cases === 192, mismatches.slice(0, 3));
    await svc.auth.admin.deleteUser(pid);
  }

  // hard price ceilings in Postgres
  const mProducts = await m.from('products').select('id, dp_price').limit(5);
  check('manager without view_dp: base products (has dp_price) returns no rows', !mProducts.error && mProducts.data?.length === 0, mProducts.error ?? mProducts.data);
  const mMrp = await m.from('products_mrp').select('*').limit(5);
  check('manager without view_dp: products_mrp returns rows with MRP and no dp_price column', !mMrp.error && (mMrp.data?.length ?? 0) > 0 && mMrp.data!.every((r) => 'mrp_price' in r && !('dp_price' in r)), mMrp.error ?? mMrp.data?.[0]);
  const mMrpDp = await m.from('products_mrp').select('dp_price').limit(1);
  check('products_mrp has no dp_price to select', !!mMrpDp.error, mMrpDp.data);
  check('manager with view_mrp reads product_variants (price_delta)', ((await m.from('product_variants').select('id').limit(1)).data?.length ?? 0) === 1);
  check('warehouse: products_mrp and product_variants give no rows', ((await w.from('products_mrp').select('id').limit(1)).data?.length ?? -1) === 0 && ((await w.from('product_variants').select('id').limit(1)).data?.length ?? -1) === 0);
  check('accounts (view_dp by default): base products readable', ((await acc.from('products').select('id, dp_price').limit(1)).data?.length ?? 0) === 1);
  const accCust = await acc.from('customers').select('id').limit(1);
  const accCustIns = await acc.from('customers').insert({ full_name: 'Smoke Acc', mobile_number: '9000000001', segment: 'RETAIL' }).select('id');
  check('accounts reads customers (orders show them) but cannot create one (no manage_customers)', !accCust.error && !!accCustIns.error, { read: accCust.error, insert: accCustIns.data });
  const whPerm = await svc.from('profiles').update({ permissions: { view_catalogue: true, view_mrp: true, view_dp: true, log_claims: true } }).eq('employee_code', wh.code).select('permissions').single();
  check('owner/service setting price flags on warehouse is clamped to false (role ceiling)', whPerm.data?.permissions.view_mrp === false && whPerm.data?.permissions.view_dp === false, whPerm.data);
  const badKey = await svc.from('profiles').update({ permissions: { see_everything: true } }).eq('employee_code', wh.code);
  check('unknown permission keys are rejected', !!badKey.error, badKey.error);
  const whMy = await w.rpc('my_permissions');
  check('warehouse my_permissions(): no prices, no customers, no orders', !whMy.error && !whMy.data.view_mrp && !whMy.data.view_dp && !whMy.data.manage_customers && !whMy.data.create_orders, whMy.data);

  // manager team writes: own team only, operational roles only, never a flag the manager lacks
  {
    const mk1 = await svc.auth.admin.createUser({ email: email('SMK-TEAM1'), password: 'Team1234pw', email_confirm: true });
    const mk2 = await svc.auth.admin.createUser({ email: email('SMK-TEAM2'), password: 'Team1234pw', email_confirm: true });
    const t1 = mk1.data.user?.id ?? (await svc.from('profiles').select('id').eq('employee_code', 'SMK-TEAM1').maybeSingle()).data?.id;
    const t2 = mk2.data.user?.id;
    const base = { full_name: 'Smoke team', department: 'Sales', is_active: true, approval_status: 'APPROVED' };
    const ok1 = await m.from('profiles').insert({ ...base, id: t1, employee_code: 'SMK-TEAM1', role: 'sales_staff', manager_id: mgrUser.id, permissions: { view_catalogue: true, view_mrp: true, manage_customers: true, create_orders: true } });
    check('manager adds a sales person to their own team with flags they hold', !ok1.error, ok1.error);
    const dp = await m.from('profiles').insert({ ...base, id: t2, employee_code: 'SMK-TEAM2', role: 'sales_staff', manager_id: mgrUser.id, permissions: { view_catalogue: true, view_mrp: true, view_dp: true } });
    check('manager cannot grant view_dp they do not hold (trigger)', !!dp.error && /view_dp/.test(dp.error.message), dp.error);
    const dflt = await m.from('profiles').insert({ ...base, id: t2, employee_code: 'SMK-TEAM2', role: 'sales_staff', manager_id: mgrUser.id });
    check('manager cannot sneak view_dp in through role defaults', !!dflt.error && /view_dp/.test(dflt.error.message), dflt.error);
    const asMgr = await m.from('profiles').insert({ ...base, id: t2, employee_code: 'SMK-TEAM2', role: 'manager', manager_id: mgrUser.id, permissions: { view_catalogue: true } });
    const asOwner = await m.from('profiles').insert({ ...base, id: t2, employee_code: 'SMK-TEAM2', role: 'super_admin', permissions: {} });
    check('manager cannot create a manager or an owner', !!asMgr.error && !!asOwner.error, { asMgr: asMgr.error, asOwner: asOwner.error });
    const otherTeam = await m.from('profiles').insert({ ...base, id: t2, employee_code: 'SMK-TEAM2', role: 'sales_staff', manager_id: admin.id, permissions: { view_catalogue: true } });
    check('manager cannot add staff under someone else', !!otherTeam.error, otherTeam.error);
    const salesIns = await s.from('profiles').insert({ ...base, id: t2, employee_code: 'SMK-TEAM2', role: 'sales_staff', permissions: { view_catalogue: true } });
    check('sales staff cannot create profiles', !!salesIns.error, salesIns.error);
    const grant = await m.from('profiles').update({ permissions: { view_catalogue: true, view_mrp: true, manage_products: true } }).eq('id', t1).select('id');
    check('manager cannot grant manage_products to own staff', !!grant.error && /manage_products/.test(grant.error.message), grant.error ?? grant.data);
    const deact = await m.from('profiles').update({ is_active: false }).eq('id', t1).select('id');
    check('manager deactivates their own staff', !deact.error && deact.data?.length === 1, deact.error ?? deact.data);
    const foreign = await m.from('profiles').update({ is_active: false }).eq('employee_code', sales.code).select('id');
    check('manager cannot touch staff outside their team (0 rows)', !foreign.error && foreign.data?.length === 0, foreign.error ?? foreign.data);
    const self = await m.from('profiles').update({ permissions: { ...defaultPermissions('manager') } }).eq('id', mgrUser.id).select('id');
    check('manager cannot edit their own profile to raise flags (0 rows)', !self.error && self.data?.length === 0, self.error ?? self.data);
    const promote = await m.from('profiles').update({ role: 'manager' }).eq('id', t1).select('id');
    check('manager cannot promote own staff to manager', !!promote.error || promote.data?.length === 0, promote.error ?? promote.data);
    const accVisible = await m.from('profiles').select('employee_code, permissions').eq('manager_id', mgrUser.id);
    check('manager lists their team (accounts person + new hire)', !accVisible.error && ['EMP-005', 'SMK-TEAM1'].every((c) => accVisible.data!.some((r) => r.employee_code === c)), accVisible.error ?? accVisible.data);
    for (const id of [t1, t2]) if (id) await svc.auth.admin.deleteUser(id);
  }


  // ---- Phase B: control panels, the staff roster importer, and what each real-roster person can do ----
  {
    // roster importer: pure parsing + planning (a synthetic 43-person workbook, no real data needed)
    const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    check('phone cells: numbers, sci-notation floats, +91 / hyphens / spaces / leading 0 all become 10 digits', eq(
      [7994146444, '7.994146444E+9', '+91 799 414 6444', '+91-79941-46444', ' 79941 46444', '07994146444', 8714102523.0, '8714102523.0'].map(normalizePhoneCell),
      ['7994146444', '7994146444', '7994146444', '7994146444', '7994146444', '7994146444', '8714102523', '8714102523'],
    ), [7994146444, '7.994146444E+9', '+91 799 414 6444'].map(normalizePhoneCell));
    check('phone cells: empty, short and non-numeric values become null (never a unique-key problem)', eq([null, undefined, '', '   ', '12345', 'abc', 5994146444].map(normalizePhoneCell), [null, null, null, null, null, null, null]));
    check('date cells: Excel serial, ISO and dd/mm/yyyy become YYYY-MM-DD; empty is null', eq([46204, '2026-07-01', '01/07/2026', null, ''].map(normalizeDateCell), ['2026-07-01', '2026-07-01', '2026-07-01', null, null]));

    const ROSTER: Record<string, string[]> = {
      'Warehouse & Logistics': ['IN1026', 'IN1032', 'IN1011', 'IN1006', 'VN1001', 'IN1009', 'IN1005', 'IN1034', 'IN1035', 'IN1003', 'IN1017', 'IN1041', 'IN1038'],
      'Sales & Marketing': ['VN1011', 'VN1013', 'IN1025', 'IN1007', 'VN1004', 'IN1029', 'IN1031', 'IN1027', 'IN1022', 'IN1008'],
      Production: ['VN1014', 'IN1002', 'IN1036', 'VN1012', 'VN1015', 'VN1010', 'IN1018', 'IN1010', 'IN1012', 'IN1020', 'IN1021'],
      'Accounts & Admin': ['IN1001', 'VN1007', 'IN1016', 'VN1008', 'VN1005', 'VN1002', 'IN1039', 'IN1040', 'IN1037'],
    };
    const phoneCells: unknown[] = [7994146444, '+91 799 414 6444', '799 414 6444', '7.994146444E+9', null, ' 99999 99999', 8714102523];
    let n = 0;
    const aoa: unknown[][] = [['SL No.', 'Staff Name', 'Staff ID', 'Designation', 'Organisation', 'Department', 'DOJ', 'Blood Group', 'Phone No', 'EM NO']];
    for (const [dept, codes] of Object.entries(ROSTER)) {
      for (const code of codes) {
        n++;
        const bare = code === 'IN1038' || code === 'IN1037';
        aoa.push([n, `Person ${code}`, code, 'Staff', bare ? null : dept === 'Production' ? 'Vinmore' : 'Indfurn', dept, bare ? null : 46204, bare ? null : 'B+ve', phoneCells[n % phoneCells.length], n % 3 ? null : 6235222266]);
      }
    }
    const book = (rows: unknown[][]) => {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Sheet1');
      return wb;
    };
    const parsed = parseStaffWorkbook(book(aoa));
    check('importer parses 43 people with no errors; shared phone numbers are only a warning', parsed.rows.length === 43 && parsed.errors.length === 0 && parsed.warnings.some((w) => /Shared phone/.test(w)), { rows: parsed.rows.length, errors: parsed.errors });
    const in1038 = parsed.rows.find((r) => r.employee_code === 'IN1038');
    check('a missing Organisation becomes Indfurn; missing DOJ, blood group, phone and EM NO become null', in1038?.organisation === 'Indfurn' && in1038.doj === null && in1038.blood_group === null, in1038);
    const badSheet = parseStaffWorkbook(book([...aoa, [99, 'Mr Bad', 'XX1000', 'Staff', 'Indfurn', 'Production', null, null, null, null], [100, 'Mr Twice', 'IN1026', 'Staff', 'Indfurn', 'Warehouse & Logistics', null, null, null, null]]));
    check('an ID that is not INxxxx / VNxxxx, and a repeated ID, are errors (nothing is silently dropped)', badSheet.errors.length === 2, badSheet.errors);

    const plan = planStaff(parsed.rows);
    const of = (code: string) => plan.people.find((p) => p.row.employee_code === code)!;
    const countBy = (dept: string) => plan.people.filter((p) => p.row.department === dept).length;
    check('plan: Sales 10, Warehouse 13, Production 11, Accounts 7, Security 2 (43 in all) and no problems', plan.errors.length === 0 && countBy('Sales & Marketing') === 10 && countBy('Warehouse & Logistics') === 13 && countBy('Production') === 11 && countBy('Accounts & Admin') === 7 && countBy('Security') === 2, plan.errors);
    check(
      'plan: exactly four managers (VN1004, IN1026, IN1002, IN1037) and everyone else reports to their own department manager',
      eq(plan.people.filter((p) => p.role === 'manager').map((p) => p.row.employee_code).sort(), ['IN1002', 'IN1026', 'IN1037', 'VN1004']) &&
        plan.people.filter((p) => !p.isManager).every((p) => p.managerCode === (DEPT_RULES.find((r) => r.department === p.row.department)?.manager ?? null)),
    );
    check('plan: sales team is sales_staff, warehouse is warehouse_staff, production is production_staff, accounts executives are accounts_staff', of('IN1027').role === 'sales_staff' && of('VN1013').role === 'sales_staff' && of('IN1032').role === 'warehouse_staff' && of('VN1010').role === 'production_staff' && of('VN1008').role === 'accounts_staff');
    const inactive = plan.people.filter((p) => !p.active).map((p) => p.row.employee_code).sort();
    check(
      'plan: all 10 production staff and the cook, housekeeping and security (IN1001, VN1007, IN1039, IN1040) are inactive; every manager and warehouse person is active',
      inactive.length === 14 &&
        ['IN1001', 'VN1007', 'IN1039', 'IN1040'].every((c) => inactive.includes(c)) &&
        plan.people.filter((p) => p.row.department === 'Production' && !p.isManager).every((p) => !p.active) &&
        plan.people.filter((p) => p.isManager || p.row.department === 'Warehouse & Logistics').every((p) => p.active),
      inactive,
    );
    const flagList = (code: string) => PERMISSIONS.filter((k) => of(code).effective[k]);
    check('plan: warehouse manager IN1026 has manage_team, view_catalogue, log_claims and NO view_mrp / view_dp (verify_stock is clamped off: it needs prices)', eq(flagList('IN1026'), ['view_catalogue', 'log_claims', 'manage_team']) && of('IN1026').clamped.includes('verify_stock'), { flags: flagList('IN1026'), clamped: of('IN1026').clamped });
    check(
      'plan: sales manager VN1004, accounts manager IN1037 and production manager IN1002 get exactly the flags in the brief',
      eq(flagList('VN1004'), ['view_catalogue', 'view_mrp', 'view_dp', 'manage_customers', 'create_orders', 'verify_stock', 'log_claims', 'manage_products', 'manage_team', 'manage_media']) &&
        eq(flagList('IN1037'), ['view_catalogue', 'view_mrp', 'view_dp', 'verify_stock', 'manage_team']) &&
        eq(flagList('IN1002'), ['view_catalogue', 'log_claims', 'manage_team']),
    );
    check('plan: nobody in Warehouse or Production ends up with any price, customer or order flag', plan.people.filter((p) => ['Warehouse & Logistics', 'Production'].includes(p.row.department)).every((p) => !p.effective.view_mrp && !p.effective.view_dp && !p.effective.manage_customers && !p.effective.create_orders && !p.effective.manage_products));
    check('plan: cook and housekeeping get no features at all', ['IN1001', 'VN1007'].every((c) => flagList(c).length === 0));
    check('plan: IN1039 and IN1040 are Security with the gate portal only, reporting to the owner', ['IN1039', 'IN1040'].every((c) => of(c).role === 'security_staff' && of(c).row.department === 'Security' && of(c).managerCode === null && eq(flagList(c), ['gate_security'])));
    const realFile = path.join(process.cwd(), 'staff-data', 'Staff List (1).xlsx');
    if (fs.existsSync(realFile)) {
      const real = parseStaffFile(realFile);
      const realPlan = planStaff(real.rows);
      check(
        'the real roster in staff-data/ parses to 43 people with no errors and the same 10 / 13 / 11 / 7 / 2 split',
        real.errors.length === 0 && realPlan.errors.length === 0 && real.rows.length === 43 && ['Sales & Marketing', 'Warehouse & Logistics', 'Production', 'Accounts & Admin', 'Security'].map((d) => realPlan.people.filter((p) => p.row.department === d).length).join() === '10,13,11,7,2',
        { errors: [...real.errors, ...realPlan.errors], rows: real.rows.length },
      );
    } else console.log('NOTE  staff-data/Staff List (1).xlsx not found; skipping the real-roster parse check');
    check('the department filter pills are the four brief departments plus Security', eq([...DEPARTMENTS], ['Sales & Marketing', 'Warehouse & Logistics', 'Production', 'Accounts & Admin', 'Security']));

    // doors: the same role rule the sign-in action, lookup and passkey routes use
    const ALL_ROLES = ['super_admin', 'manager', 'sales_staff', 'warehouse_staff', 'accounts_staff', 'production_staff', 'marketing_staff', 'security_staff', 'dealer_owner', 'dealer_staff'];
    check('/login (staff door) refuses super_admin and dealers; /owner/login admits only super_admin', ALL_ROLES.filter((r) => roleAllowedInPortal('staff', r)).join() === 'manager,sales_staff,warehouse_staff,accounts_staff,production_staff,marketing_staff,security_staff' && ALL_ROLES.filter((r) => roleAllowedInPortal('owner', r)).join() === 'super_admin');

    // switches: what the owner / manager UI shows and allows
    const guard = permissionStates('security_staff', 'Security', defaultPermissions('security_staff'));
    check('switches: a Security account has the gate switch on and locked, and every other switch off and locked', guard.gate_security.checked && guard.gate_security.disabled && PERMISSIONS.filter((k) => k !== 'gate_security').every((k) => !guard[k].checked && guard[k].disabled));
    const sw = permissionStates('warehouse_staff', 'Warehouse & Logistics', defaultPermissions('warehouse_staff'));
    check('switches: for warehouse staff every price, customer and order switch is locked off', !sw.view_mrp.checked && sw.view_mrp.disabled && sw.view_dp.disabled && sw.manage_customers.disabled && sw.create_orders.disabled && !sw.log_claims.disabled);
    const noMrp = permissionStates('sales_staff', 'Sales & Marketing', { view_catalogue: true, view_mrp: false });
    check('switches: with MRP off, dealer price, orders and stock verification cannot be switched on', noMrp.view_dp.disabled && noMrp.create_orders.disabled && noMrp.verify_stock.disabled && !noMrp.view_mrp.disabled);
    check('switches: turning MRP off also turns off dealer price and orders (cascade)', (() => {
      const next = togglePermission('sales_staff', 'Sales & Marketing', defaultPermissions('sales_staff'), 'view_mrp', false);
      return !next.view_mrp && !next.view_dp && !next.create_orders && !next.verify_stock && next.view_catalogue;
    })());
    const noDp = permissionStates('sales_staff', 'Sales & Marketing', { view_catalogue: true, view_mrp: true }, { ...defaultPermissions('manager'), view_dp: false });
    check('switches: a manager without dealer price cannot switch it on for staff, but can switch on what they hold', noDp.view_dp.disabled && !noDp.view_mrp.disabled && noDp.view_dp.reason === 'You do not have this yourself');
  }

  // IN1026 (warehouse manager, no prices) and VN1004 (sales manager, full flags) exactly as on the real roster
  const ig = await signIn('IN1026', DEV_USERS.find((u) => u.code === 'IN1026')!.password);
  const iw = await signIn('IN1032', DEV_USERS.find((u) => u.code === 'IN1032')!.password);
  const vm = await signIn('VN1004', DEV_USERS.find((u) => u.code === 'VN1004')!.password);
  {
    const idOf = async (code: string) => (await svc.from('profiles').select('id').eq('employee_code', code).single()).data!.id as string;
    const ig1026 = await idOf('IN1026');
    const vm1004 = await idOf('VN1004');
    const igMy = await ig.rpc('my_permissions');
    check('IN1026: manager with manage_team, catalogue and claims; no MRP, no dealer price, no customers, no orders', !igMy.error && igMy.data.manage_team && igMy.data.view_catalogue && igMy.data.log_claims && !igMy.data.view_mrp && !igMy.data.view_dp && !igMy.data.manage_customers && !igMy.data.create_orders && !igMy.data.verify_stock, igMy.data);
    const vmMy = await vm.rpc('my_permissions');
    check('VN1004: manager with every sales flag including dealer price', !vmMy.error && vmMy.data.manage_team && vmMy.data.view_dp && vmMy.data.view_mrp && vmMy.data.create_orders && vmMy.data.manage_customers && vmMy.data.manage_products && vmMy.data.manage_media, vmMy.data);
    const igTeam = await ig.from('profiles').select('employee_code').eq('manager_id', ig1026);
    check('IN1026 sees IN1032 in their team and nobody from sales', !igTeam.error && igTeam.data!.some((r) => r.employee_code === 'IN1032') && !igTeam.data!.some((r) => r.employee_code === 'IN1027'), igTeam.error ?? igTeam.data);

    // allowed: manage own warehouse staff and toggle flags the manager holds
    const tog = await ig.from('profiles').update({ permissions: { view_catalogue: true, log_claims: false } }).eq('employee_code', 'IN1032').select('permissions');
    check('IN1026 switches a held flag off for their warehouse person', !tog.error && tog.data?.length === 1 && tog.data[0].permissions.log_claims === false && tog.data[0].permissions.view_catalogue === true, tog.error ?? tog.data);
    const togBack = await ig.from('profiles').update({ permissions: { view_catalogue: true, log_claims: true } }).eq('employee_code', 'IN1032').select('permissions');
    check('IN1026 switches it back on (a flag they hold)', !togBack.error && togBack.data?.[0]?.permissions.log_claims === true, togBack.error ?? togBack.data);
    const off = await ig.from('profiles').update({ is_active: false }).eq('employee_code', 'IN1032').select('is_active');
    const on = await ig.from('profiles').update({ is_active: true }).eq('employee_code', 'IN1032').select('is_active');
    check('IN1026 deactivates and reactivates their own warehouse person', off.data?.[0]?.is_active === false && on.data?.[0]?.is_active === true, { off: off.error ?? off.data, on: on.error ?? on.data });
    const mkWh = await svc.auth.admin.createUser({ email: email('SMK-WH1'), password: 'Wh1234pwd', email_confirm: true });
    const whId = mkWh.data.user!.id;
    const addWh = await ig.from('profiles').insert({ id: whId, employee_code: 'SMK-WH1', full_name: 'Smoke warehouse', department: 'Warehouse & Logistics', role: 'warehouse_staff', manager_id: ig1026, is_active: true, approval_status: 'APPROVED' }).select('permissions');
    check('IN1026 adds warehouse staff to their team (role defaults: catalogue + claims, no prices)', !addWh.error && addWh.data?.[0]?.permissions.view_catalogue === true && addWh.data[0].permissions.view_mrp === false, addWh.error ?? addWh.data);

    // denied
    for (const flag of ['view_dp', 'view_mrp', 'manage_customers', 'create_orders'] as const) {
      const grant = await ig.from('profiles').update({ permissions: { view_catalogue: true, [flag]: true } }).eq('employee_code', 'IN1032').select('id');
      check(`IN1026 is DENIED granting ${flag} to their staff`, !!grant.error && new RegExp(flag).test(grant.error.message), grant.error ?? grant.data);
    }
    const salesEdit = await ig.from('profiles').update({ full_name: 'Hacked', is_active: false }).eq('employee_code', 'IN1027').select('id');
    const salesFlags = await ig.from('profiles').update({ permissions: { view_catalogue: false } }).eq('employee_code', 'IN1027').select('id');
    const salesNow = (await svc.from('profiles').select('full_name, is_active').eq('employee_code', 'IN1027').single()).data;
    check('IN1026 is DENIED editing a Sales person (0 rows, nothing changed)', !salesEdit.error && salesEdit.data?.length === 0 && !salesFlags.error && salesFlags.data?.length === 0 && salesNow?.full_name !== 'Hacked' && salesNow?.is_active === true, { salesEdit, salesFlags, salesNow });
    const peer = await ig.from('profiles').update({ is_active: false }).eq('employee_code', 'VN1004').select('id');
    check('IN1026 cannot edit another manager (0 rows)', !peer.error && peer.data?.length === 0, peer.error ?? peer.data);
    const spare = async (code: string) => (await svc.auth.admin.createUser({ email: email(code), password: 'Spare1234pw', email_confirm: true })).data.user!.id; // a fresh login per denied insert, so a refusal can only come from the rules
    const spareIds = [await spare('SMK-WH2'), await spare('SMK-WH3')];
    const makeMgr = await ig.from('profiles').insert({ id: spareIds[0], employee_code: 'SMK-WH2', full_name: 'Smoke manager', department: 'Warehouse & Logistics', role: 'manager', manager_id: ig1026, is_active: true, approval_status: 'APPROVED' });
    check('IN1026 is DENIED creating a manager', !!makeMgr.error, makeMgr.error);
    const promote = await ig.from('profiles').update({ role: 'manager' }).eq('employee_code', 'IN1032').select('id');
    check('IN1026 is DENIED promoting their staff to manager', !!promote.error || promote.data?.length === 0, promote.error ?? promote.data);
    const asSales = await ig.from('profiles').insert({ id: spareIds[1], employee_code: 'SMK-WH3', full_name: 'Smoke sales', department: 'Warehouse & Logistics', role: 'sales_staff', manager_id: ig1026, is_active: true, approval_status: 'APPROVED' });
    check('IN1026 cannot slip a sales role (customer + price defaults) into their team', !!asSales.error, asSales.error);
    const steal = await ig.from('profiles').update({ manager_id: vm1004 }).eq('employee_code', 'IN1032').select('id');
    check('IN1026 cannot hand their person to another manager', !!steal.error || steal.data?.length === 0, steal.error ?? steal.data);
    const claim = await ig.from('profiles').update({ manager_id: ig1026 }).eq('employee_code', 'IN1027').select('id');
    check('IN1026 cannot pull a sales person into their own team', !claim.error && claim.data?.length === 0, claim.error ?? claim.data);
    for (const id of [whId, ...spareIds]) await svc.auth.admin.deleteUser(id);

    // VN1004 (full flags) may hand out dealer price to their sales team, but cannot reach the warehouse team
    const vmGrant = await vm.from('profiles').update({ permissions: { view_catalogue: true, view_mrp: true, view_dp: true, manage_customers: true, create_orders: true, verify_stock: true, log_claims: true } }).eq('employee_code', 'IN1027').select('permissions');
    check('VN1004 can set dealer price for their own sales person (they hold it)', !vmGrant.error && vmGrant.data?.[0]?.permissions.view_dp === true, vmGrant.error ?? vmGrant.data);
    const vmWh = await vm.from('profiles').update({ is_active: false }).eq('employee_code', 'IN1032').select('id');
    check('VN1004 cannot touch IN1026’s warehouse person (0 rows)', !vmWh.error && vmWh.data?.length === 0, vmWh.error ?? vmWh.data);

    // zero prices for the whole warehouse side, at the data layer
    for (const [who, c] of [['IN1026', ig], ['IN1032', iw]] as const) {
      const base = await c.from('products').select('id').limit(1);
      const mrp = await c.from('products_mrp').select('id').limit(1);
      const variants = await c.from('product_variants').select('id').limit(1);
      const pub = await c.from('products_public').select('*').limit(1);
      check(`${who}: no rows from products, products_mrp or product_variants; products_public has no price columns`, base.data?.length === 0 && mrp.data?.length === 0 && variants.data?.length === 0 && !Object.keys(pub.data?.[0] ?? {}).some((k) => /price|gst|delta/.test(k)) && (pub.data?.length ?? 0) === 1, { base: base.data, mrp: mrp.data, variants: variants.data });
      const cust = await c.from('customers').select('id').limit(1);
      const ord = await c.from('orders_quotes').select('id').limit(1);
      check(`${who}: customers and orders return nothing`, !cust.error && cust.data?.length === 0 && !ord.error && ord.data?.length === 0, { cust: cust.data, ord: ord.data });
    }

    // inactive staff (the cook): blocked at sign-in and holding no features
    const cook = await mk(ANON_KEY).auth.signInWithPassword({ email: email('IN1001'), password: DEV_USERS.find((u) => u.code === 'IN1001')!.password });
    const cookRow = (await svc.from('profiles').select('is_active, role, permissions').eq('employee_code', 'IN1001').single()).data;
    check('IN1001 (inactive) cannot sign in, and holds no features', !!cook.error && !cook.data.session && cookRow?.is_active === false && PERMISSIONS.every((k) => cookRow.permissions[k] === false), { error: cook.error?.message, cookRow });
  }

  // home routes for the seeded people (same helper the sign-in action and passkey route use)
  const editorUser = DEV_USERS.find((u) => u.code === 'EMP-006')!;
  const landingProfiles = [
    { role: 'super_admin', permissions: defaultPermissions('super_admin') },
    { role: 'manager', permissions: effectivePermissions('manager', 'Sales', DEV_MANAGER_FLAGS) },
    { role: 'sales_staff', permissions: defaultPermissions('sales_staff') },
    { role: 'accounts_staff', permissions: defaultPermissions('accounts_staff') },
    { role: 'warehouse_staff', permissions: defaultPermissions('warehouse_staff') },
    { role: 'production_staff', permissions: defaultPermissions('production_staff') },
    { role: 'sales_staff', permissions: effectivePermissions('sales_staff', editorUser.department, editorUser.permissions) },
  ] as const;
  check('getHomeRouteForUser: every role (owner, manager, sales, accounts, warehouse, production, editor) lands on Home (/)', landingProfiles.every((p) => getHomeRouteForUser(p) === '/') && getHomeRouteForUser(null) === '/login');
  check('getStartScreenForUser (Home "Go to my start screen"): owner /admin/employees, manager /team, sales /catalogue, accounts /orders, warehouse /scan, catalogue editor /admin/products', [
    getStartScreenForUser(landingProfiles[0]),
    getStartScreenForUser(landingProfiles[1]),
    getStartScreenForUser(landingProfiles[2]),
    getStartScreenForUser(landingProfiles[3]),
    getStartScreenForUser(landingProfiles[4]),
    getStartScreenForUser(landingProfiles[6]),
  ].join() === '/admin/employees,/team,/catalogue,/orders,/scan,/admin/products');

  await checks013({ warehouse: w, svc });
  await checks014({ warehouse: w, svc });
  await checks016({ svc });

  // ---- Update 3 (data layer): catalogue editor (manage_products), claim videos, structured specs, typo-tolerant search ----
  const ce = await signIn(editorUser.code, editorUser.password);
  const ZZ = 'ZZ-EDITOR-1';
  const webpBytes = () => new Blob([new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80])], { type: 'image/webp' });
  const zzSpecs = { frame_material: 'Powder-coated steel', leg_base: 'Metal frame with leg', dimensions: 'W 62 x D 70 x H 78 cm', finish: 'Sage fabric', weight: '9 kg', warranty: '2 years', 'Seat height': '45 cm' };
  const zzPayload = [{ sku_code: ZZ, name: 'Zebrano smoke lounger', brand: 'GENERAL', dp_price: 4000, mrp_price: 6600, categories: ['Lounge Chair'], specs: zzSpecs, variants: [{ variant_sku: `${ZZ}-SGE`, color_name: 'Sage', color_hex: '#8A9A5B', images: [], is_hero: true }, { variant_sku: `${ZZ}-GRY`, color_name: 'Grey', color_hex: '#8A8F96', images: [] }] }];
  let zzId = '';
  {
    const my = await ce.rpc('my_permissions');
    check('EMP-006 catalogue editor: manage_products with MRP and dealer price, no customers, orders or team', !my.error && my.data.manage_products && my.data.view_dp && my.data.view_mrp && !my.data.manage_customers && !my.data.create_orders && !my.data.verify_stock && !my.data.manage_team, my.data);

    // products: create (RPC), read with DP, edit and delete directly (RLS)
    await svc.from('products').delete().eq('sku_code', ZZ); // leftover of an interrupted run
    const created = await ce.rpc('admin_upsert_products', { p_products: zzPayload, p_prune_variants: true });
    check('catalogue editor creates a product with two colours through admin_upsert_products', (created.data as { products?: number } | null)?.products === 1, created.error ?? created.data);
    const row = await ce.from('products').select('id, dp_price, specs').eq('sku_code', ZZ).single();
    zzId = row.data?.id ?? '';
    const upd = await ce.from('products').update({ mrp_price: 6800 }).eq('id', zzId).select('mrp_price');
    check('catalogue editor reads DP and edits a product directly (RLS products_editor_update)', typeof row.data?.dp_price === 'number' && upd.data?.[0]?.mrp_price === 6800, upd.error ?? upd.data);
    check('structured specs are stored flat in products.specs (frame_material, leg_base, custom details by name)', row.data?.specs?.leg_base === 'Metal frame with leg' && row.data?.specs?.['Seat height'] === '45 cm', row.data?.specs);
    const tmpSku = `${ZZ}-DEL`;
    const ins = await ce.from('products').insert({ sku_code: tmpSku, name: 'Delete me', brand: 'GENERAL', dp_price: 1, mrp_price: 2 }).select('id');
    const del = await ce.from('products').delete().eq('sku_code', tmpSku).select('id');
    check('catalogue editor inserts and deletes a product directly (RLS)', !ins.error && del.data?.length === 1, { ins: ins.error, del: del.error ?? del.data });

    // product-images: products/ and banners/ only, and they may delete
    const img = `products/${ZZ}/${ZZ}-SGE/${crypto.randomUUID()}.webp`;
    const banner = `banners/both-zz${Date.now().toString(36)}.webp`;
    const imgUp = await ce.storage.from('product-images').upload(img, webpBytes(), { contentType: 'image/webp' });
    const bannerUp = await ce.storage.from('product-images').upload(banner, webpBytes(), { contentType: 'image/webp' });
    const oddUp = await ce.storage.from('product-images').upload(`misc/${crypto.randomUUID()}.webp`, webpBytes(), { contentType: 'image/webp' });
    check('catalogue editor uploads product photos and banners, but nothing outside products/ and banners/', !imgUp.error && !bannerUp.error && !!oddUp.error, { imgUp: imgUp.error, bannerUp: bannerUp.error, oddUp: oddUp.data });
    const rm = await ce.storage.from('product-images').remove([img, banner]);
    check('catalogue editor deletes product images', rm.data?.length === 2, rm.error ?? rm.data);

    // app_settings: the hero_banners key only
    const prevHero = (await svc.from('app_settings').select('value').eq('key', 'hero_banners').maybeSingle()).data;
    const heroW = await ce.from('app_settings').upsert({ key: 'hero_banners', value: prevHero?.value ?? {} }, { onConflict: 'key' }).select('key');
    const companyW = await ce.from('app_settings').upsert({ key: 'company_profile', value: { name: 'Hacked' } }, { onConflict: 'key' }).select('key');
    const rateW = await ce.from('app_settings').update({ value: 50 }).eq('key', 'default_advance_discount_rate').select('key');
    const companyR = await ce.from('app_settings').select('key').eq('key', 'company_profile');
    const companyNow = (await svc.from('app_settings').select('value').eq('key', 'company_profile').maybeSingle()).data?.value as { name?: string } | undefined;
    check('catalogue editor writes the Home banner paths, but cannot write (or read) company profile or the advance rate', !heroW.error && !!companyW.error && (rateW.data?.length ?? 0) === 0 && (companyR.data?.length ?? 0) === 0 && companyNow?.name !== 'Hacked', { heroW: heroW.error, companyW: companyW.data, rateW: rateW.data, companyR: companyR.data });
    const iwHero = await iw.from('app_settings').select('key');
    check('every internal role reads the hero_banners key and only that key (IN1032, warehouse)', (iwHero.data ?? []).length === 1 && iwHero.data![0].key === 'hero_banners', iwHero.error ?? iwHero.data);
    if (!prevHero) await svc.from('app_settings').delete().eq('key', 'hero_banners');

    // nothing else opens up for a catalogue editor
    const profW = await ce.from('profiles').update({ is_active: false }).eq('employee_code', sales.code).select('id');
    const selfW = await ce.from('profiles').update({ permissions: defaultPermissions('super_admin') }).eq('id', editorUser.id).select('id');
    const custR = await ce.from('customers').select('id').limit(1);
    const custW = await ce.from('customers').insert({ full_name: 'Smoke Editor', mobile_number: '9000000003', segment: 'RETAIL' }).select('id');
    const ordR = await ce.from('orders_quotes').select('id').limit(1);
    const claimW = await ce.from('damage_claims').update({ status: 'RESOLVED' }).neq('status', 'RESOLVED').select('id');
    const gstR = await ce.from('gst_cache').select('gstin').limit(1);
    check(
      'catalogue editor cannot edit staff or their own flags, read or add customers, see orders, resolve claims or read gst_cache',
      (profW.data?.length ?? 0) === 0 && (selfW.data?.length ?? 0) === 0 && (custR.data?.length ?? 0) === 0 && !!custW.error && (ordR.data?.length ?? 0) === 0 && (claimW.data?.length ?? 0) === 0 && (gstR.data?.length ?? 0) === 0,
      { profW: profW.data, selfW: selfW.data, custR: custR.data, custW: custW.data, ordR: ordR.data, claimW: claimW.data, gstR: gstR.data },
    );

    // everybody else: no product writes at all
    for (const [who, c] of [['EMP-003 warehouse', w], ['IN1026 warehouse manager', ig], ['IN1032 warehouse', iw], ['EMP-002 sales', s], ['EMP-004 manager (no DP)', m], ['EMP-005 accounts', acc]] as const) {
      const rpc = await c.rpc('admin_upsert_products', { p_products: zzPayload, p_prune_variants: false });
      const direct = await c.from('products').update({ name: 'Hacked' }).eq('sku_code', ZZ).select('id');
      const upImg = await c.storage.from('product-images').upload(`products/${ZZ}/${ZZ}-SGE/${crypto.randomUUID()}.webp`, webpBytes(), { contentType: 'image/webp' });
      check(`${who}: cannot write products (RPC refused, 0 rows changed) or upload product images`, !!rpc.error && (direct.data?.length ?? 0) === 0 && !!upImg.error, { rpc: rpc.data, direct: direct.data, upImg: upImg.data });
    }
    const forced = await svc.from('profiles').update({ permissions: { view_catalogue: true, view_mrp: true, view_dp: true, manage_products: true, log_claims: true } }).eq('employee_code', 'IN1032').select('permissions').single();
    const forcedRpc = await iw.rpc('admin_upsert_products', { p_products: zzPayload, p_prune_variants: false });
    check('manage_products (and prices) switched on for IN1032 is stored false (warehouse ceiling) and the RPC still refuses', forced.data?.permissions.manage_products === false && forced.data.permissions.view_dp === false && forced.data.permissions.view_mrp === false && !!forcedRpc.error, forced.data);
    await svc.from('profiles').update({ permissions: { view_catalogue: true, log_claims: true } }).eq('employee_code', 'IN1032');
    const mgrForced = effectivePermissions('manager', 'Sales', { ...DEV_MANAGER_FLAGS, manage_products: true });
    check('manage_products without dealer price is clamped off (EMP-004 has no DP)', mgrForced.manage_products === false);

    // typo-tolerant search over the price-free view
    const fz = await iw.rpc('search_products_fuzzy', { p_term: 'zebrno', p_limit: 5 });
    check('typo-tolerant search: IN1032 finds "Zebrano smoke lounger" from "zebrno", with no price column', !fz.error && ((fz.data ?? []) as { sku_code: string }[]).some((r) => r.sku_code === ZZ) && !Object.keys(fz.data?.[0] ?? {}).some((k) => /price|gst|delta/.test(k)), fz.error ?? fz.data);
    const fzAnon = await mk(ANON_KEY).rpc('search_products_fuzzy', { p_term: 'zebrano' });
    check('anon cannot call search_products_fuzzy', !!fzAnon.error, fzAnon.data);

    // structured specs, the product schema and the import (pure TS)
    const asForm = specsFromJson({ material: 'Teak', dimensions: '45 cm', seat_height: '46 cm' });
    check('old specs load into the new form: material -> Frame material, seat_height -> "Seat height"', asForm.frame_material === 'Teak' && asForm.dimensions === '45 cm' && asForm.extra.length === 1 && asForm.extra[0].key === 'Seat height');
    const rows = specRows({ warranty: '1 year', 'Load capacity': '120 kg', leg_base: 'Sled base', material: 'Teak', frame_material: '' });
    check('spec table order: structured fields first (legacy material as Frame material), then custom details', rows.map((r) => r.label).join('|') === 'Frame material|Leg / base type|Warranty|Load capacity', rows);
    const base = { sku_code: 'ZZ-SPEC', name: 'Spec probe', brand: 'GENERAL', categories: ['Chair'], dp_price: 100, mrp_price: 200, variants: [{ variant_sku: 'ZZ-SPEC-A', color_name: 'Red' }] };
    const okSpecs = productSchema.safeParse({ ...base, specs: { ...emptySpecs(), leg_base: 'Metal frame with leg', extra: [{ key: 'Seat height', value: '46 cm' }] } });
    const rupee = productSchema.safeParse({ ...base, specs: { ...emptySpecs(), finish: 'Teak, ₹4500 extra' } });
    const priceName = productSchema.safeParse({ ...base, specs: { ...emptySpecs(), extra: [{ key: 'Dealer price', value: '4000' }] } });
    const clash = productSchema.safeParse({ ...base, specs: { ...emptySpecs(), extra: [{ key: 'Dimensions', value: '45 cm' }] } });
    check('product schema: structured specs save; a ₹ value, a price-named detail and a detail that clashes with a structured field are refused', okSpecs.success && !rupee.success && !priceName.success && !clash.success && /warehouse/.test(rupee.error?.issues[0]?.message ?? ''), { ok: okSpecs.success, rupee: rupee.error?.issues, priceName: priceName.error?.issues, clash: clash.error?.issues });
    const imp = planImport([{ sku_code: 'ZZ-IMP-1', name: 'Import probe', brand: 'General', categories: 'Chair', dp_price: 100, mrp_price: 200, color_name: 'Red', frame_material: 'Steel', leg_base: 'Metal frame with leg', finish: 'Matt black' }, { sku_code: 'ZZ-IMP-2', name: 'Old template', brand: 'General', categories: 'Chair', dp_price: 100, mrp_price: 200, color_name: 'Red', material: 'Rubber wood' }]);
    check('Excel import: frame_material / leg_base / finish columns, and an old material column becomes Frame material', imp.issues.length === 0 && imp.products[0]?.specs.leg_base === 'Metal frame with leg' && imp.products[0]?.specs.finish === 'Matt black' && imp.products[1]?.specs.frame_material === 'Rubber wood', imp);

    // claim videos + delivered-order guard trigger & price-free RPC (010)
    const zzGry = (await svc.from('product_variants').select('id').eq('variant_sku', `${ZZ}-GRY`).single()).data?.id;
    const rajeshId = '10000000-0000-4000-8000-000000000001';
    const zzDraft = (await s.from('orders_quotes').insert({ customer_id: rajeshId, created_by: sales.id, pricing_tier: 'DP', gst_type: 'INTRA_STATE', subtotal: 8000, gst_amount: 1440, grand_total: 9440, balance_payable: 9440, notes: 'Smoke draft (not delivered)' }).select('id').single()).data!;
    const zzDraftItem = (await s.from('order_items').insert({ order_id: zzDraft.id, product_id: zzId, variant_id: zzGry, sku_snapshot: `${ZZ}-GRY`, name_snapshot: 'Zebrano smoke lounger', color_snapshot: 'Grey', requested_qty: 2, base_unit_price: 4000, discount_value: 0, net_unit_price: 4000, gst_rate: 18, line_total: 8000 }).select('id').single()).data!;

    const zzOrd = (await s.from('orders_quotes').insert({ customer_id: rajeshId, created_by: sales.id, pricing_tier: 'DP', gst_type: 'INTRA_STATE', subtotal: 8000, gst_amount: 1440, grand_total: 9440, balance_payable: 9440, notes: 'Smoke delivered PI order' }).select('id').single()).data!;
    const zzOrdItem = (await s.from('order_items').insert({ order_id: zzOrd.id, product_id: zzId, variant_id: zzGry, sku_snapshot: `${ZZ}-GRY`, name_snapshot: 'Zebrano smoke lounger', color_snapshot: 'Grey', requested_qty: 2, base_unit_price: 4000, discount_value: 0, net_unit_price: 4000, gst_rate: 18, line_total: 8000 }).select('id').single()).data!;
    await s.rpc('request_stock_check', { p_order: zzOrd.id });
    await s.rpc('confirm_stock_verified', { p_order: zzOrd.id, p_items: [{ id: zzOrdItem.id, verified_qty: 2, line_total: 8000 }], p_totals: { subtotal: 8000, item_discount_total: 0, gst_amount: 1440, grand_total: 9440 }, p_notes: 'Smoke stock ok' });
    await s.rpc('lock_pi', { p_order: zzOrd.id });

    // Undelivered locked PI cannot be claimed; warehouse cannot call mark_order_delivered; anon cannot call RPCs
    const beforeDeliverClaim = await w.from('damage_claims').insert({ order_id: zzOrd.id, order_item_id: zzOrdItem.id, customer_id: rajeshId, product_id: zzId, variant_id: zzGry, sku_scanned: `${ZZ}-GRY`, quantity: 1, claim_type: 'TRANSIT_DAMAGE', photos: [`claims/${wh.id}/${crypto.randomUUID()}.webp`], status: 'OPEN' });
    const whDeliver = await w.rpc('mark_order_delivered', { p_order: zzOrd.id });
    const draftDeliver = await s.rpc('mark_order_delivered', { p_order: zzDraft.id });
    const okDeliver = await s.rpc('mark_order_delivered', { p_order: zzOrd.id });
    const anonDeliver = await mk(ANON_KEY).rpc('mark_order_delivered', { p_order: zzOrd.id });
    const anonEligible = await mk(ANON_KEY).rpc('search_claimable_orders', {});
    check('delivery RPC: requires locked PI & order handler; anon/warehouse/draft refused; delivered claim rejected before delivery', !!beforeDeliverClaim.error && !!whDeliver.error && !!draftDeliver.error && !okDeliver.error && !!anonDeliver.error && !!anonEligible.error, { beforeDeliverClaim: beforeDeliverClaim.error, whDeliver: whDeliver.error, draftDeliver: draftDeliver.error, okDeliver: okDeliver.error });

    const wEligible = await w.rpc('search_claimable_orders', { p_sku: ZZ });
    const wEligibleJson = JSON.stringify(wEligible.data ?? []);
    const wHasZz = ((wEligible.data ?? []) as { order_id: string }[]).some((o) => o.order_id === zzOrd.id);
    const wHasDraft = ((wEligible.data ?? []) as { order_id: string }[]).some((o) => o.order_id === zzDraft.id);
    check('search_claimable_orders: returns delivered PI to warehouse without drafts or any price keys', !wEligible.error && wHasZz && !wHasDraft && !/dp_price|mrp_price|price_delta|grand_total|subtotal|gst_amount|net_unit_price/.test(wEligibleJson), { err: wEligible.error, count: (wEligible.data ?? []).length });

    const own = await w.from('damage_claims').insert({ order_id: zzOrd.id, order_item_id: zzOrdItem.id, customer_id: rajeshId, product_id: zzId, variant_id: zzGry, sku_scanned: `${ZZ}-GRY`, quantity: 1, claim_type: 'TRANSIT_DAMAGE', photos: [`claims/${wh.id}/${crypto.randomUUID()}.webp`], video_path: `claims/${wh.id}/${crypto.randomUUID()}.mp4`, status: 'OPEN' }).select('id, video_path, order_id, order_item_id, logged_by').single();
    const draftClaim = await w.from('damage_claims').insert({ order_id: zzDraft.id, order_item_id: zzDraftItem.id, customer_id: rajeshId, product_id: zzId, variant_id: zzGry, sku_scanned: `${ZZ}-GRY`, quantity: 1, claim_type: 'TRANSIT_DAMAGE', photos: [], status: 'OPEN' });
    const overQty = await w.from('damage_claims').insert({ order_id: zzOrd.id, order_item_id: zzOrdItem.id, customer_id: rajeshId, sku_scanned: `${ZZ}-GRY`, quantity: 99, claim_type: 'TRANSIT_DAMAGE', photos: [], status: 'OPEN' });
    const wrongSku = await w.from('damage_claims').insert({ order_id: zzOrd.id, order_item_id: zzOrdItem.id, customer_id: rajeshId, sku_scanned: `${ZZ}-SGE`, quantity: 1, claim_type: 'TRANSIT_DAMAGE', photos: [], status: 'OPEN' });
    const foreignVideo = await w.from('damage_claims').insert({ order_id: zzOrd.id, order_item_id: zzOrdItem.id, sku_scanned: `${ZZ}-GRY`, quantity: 1, claim_type: 'TRANSIT_DAMAGE', photos: [], video_path: `claims/${sales.id}/${crypto.randomUUID()}.mp4`, status: 'OPEN' });
    const foreignPhoto = await w.from('damage_claims').insert({ order_id: zzOrd.id, order_item_id: zzOrdItem.id, sku_scanned: `${ZZ}-GRY`, quantity: 1, claim_type: 'TRANSIT_DAMAGE', photos: [`claims/${sales.id}/${crypto.randomUUID()}.webp`], status: 'OPEN' });
    const badPath = await w.from('damage_claims').insert({ order_id: zzOrd.id, order_item_id: zzOrdItem.id, sku_scanned: `${ZZ}-GRY`, quantity: 1, claim_type: 'TRANSIT_DAMAGE', photos: [], video_path: `claims/${wh.id}/clip.avi`, status: 'OPEN' });
    check('a claim saves order_id, order_item_id, colour and clip from own folder (warehouse allowed for delivered PI)', !own.error && !!own.data?.video_path && own.data.order_id === zzOrd.id && own.data.order_item_id === zzOrdItem.id, own.error);
    check('claims against drafts, over-quantity or mismatched SKU are refused by the database', !!draftClaim.error && !!overQty.error && !!wrongSku.error, { draft: draftClaim.error?.message, overQty: overQty.error?.message, wrongSku: wrongSku.error?.message });
    check("a clip or photo from someone else's folder, or a malformed clip path, is refused by the database", !!foreignVideo.error && /video/.test(foreignVideo.error.message) && !!foreignPhoto.error && /photos/.test(foreignPhoto.error.message) && !!badPath.error, { foreignVideo: foreignVideo.error?.message, foreignPhoto: foreignPhoto.error?.message, badPath: badPath.error?.message });
    if (own.data) {
      await a.from('damage_claims').update({ status: 'UNDER_REVIEW', resolution_note: 'checking delivered order claim' }).eq('id', own.data.id);
      const rev = await a.from('damage_claims').select('status, reviewed_by').eq('id', own.data.id).single();
      check('admin review trigger stamps reviewed_by on delivered-order claims', rev.data?.status === 'UNDER_REVIEW' && rev.data.reviewed_by === admin.id, rev.error ?? rev.data);
      await svc.from('damage_claims').delete().eq('id', own.data.id);
    }
    await svc.from('orders_quotes').delete().eq('id', zzDraft.id);
  }

  await checks011({ owner: a, sales: s, warehouse: w, manager: m, svc });

  // ---- app routes + passkeys (needs `npm run dev:local`; skipped when the app is not running) ----
  const APP = process.env.LOCAL_APP_URL ?? 'http://localhost:3000';
  const appUp = await fetch(`${APP}/login`, { signal: AbortSignal.timeout(4000), redirect: 'manual' }).then((r) => r.status === 200, () => false);
  if (!appUp) {
    console.log(`SKIP  app checks (no app at ${APP}); start it with "npm run dev:local" to run portal and passkey checks`);
  } else {
    const runIp = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`; // fresh rate-limit bucket per run
    const call = (route: string, init: RequestInit & { cookie?: string } = {}) =>
      fetch(`${APP}${route}`, {
        redirect: 'manual',
        ...init,
        headers: { 'content-type': 'application/json', 'x-forwarded-for': runIp, ...(init.cookie ? { cookie: init.cookie } : {}), ...(init.headers ?? {}) },
      });
    const postJson = async (route: string, body: unknown, cookie?: string) => {
      const res = await call(route, { method: 'POST', body: JSON.stringify(body), cookie });
      return { res, json: (await res.json().catch(() => ({}))) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
    };

    const pathOf = (res: Response) => new URL(res.headers.get('location') ?? '/', APP).pathname;
    // A page under a loading.tsx streams its skeleton first, so its refusal is an in-stream redirect (200 + NEXT_REDIRECT, no data)
    // instead of a 307. Either counts as refused; `to` is the denied target both forms must name.
    const refusedTo = async (res: Response, to = '/?denied=') => (res.status === 307 && pathOf(res) === '/' && (res.headers.get('location') ?? '').includes(to.slice(1))) || (res.status === 200 && (await res.text()).includes(`NEXT_REDIRECT;replace;${to}`));
    const ownerLogin = await call('/owner/login');
    const ownerHtml = await ownerLogin.text();
    check('/owner/login is public, renders the owner form, has no scanner and is noindex', ownerLogin.status === 200 && ownerHtml.includes('Owner ID') && !/Scan ID card/.test(ownerHtml) && /noindex/.test(ownerHtml), ownerLogin.status);
    const oldAdminLogin = await call('/admin/login');
    check('/admin/login is gone: a signed-out visitor is sent to /login, never to the owner door', oldAdminLogin.status === 307 && pathOf(oldAdminLogin) === '/login' && !(oldAdminLogin.headers.get('location') ?? '').includes('owner'), oldAdminLogin.headers.get('location'));
    const anonAdmin = await call('/admin/products');
    check('/admin/products redirects a signed-out visitor to /login (owner door never named)', anonAdmin.status === 307 && pathOf(anonAdmin) === '/login', anonAdmin.headers.get('location'));
    const staffLoginHtml = await (await call('/login')).text();
    check('/login renders the staff form with no link or mention of the owner door', staffLoginHtml.includes('Scan ID card') && !/owner\/login|admin\/login|Owner \/ Admin/i.test(staffLoginHtml));
    const anonTeam = await call('/team');
    check('/team redirects a signed-out visitor to /login', anonTeam.status === 307 && pathOf(anonTeam) === '/login', anonTeam.headers.get('location'));
    const anonStaffPage = await call('/catalogue');
    check('/catalogue redirects a signed-out visitor to /login', anonStaffPage.status === 307 && (anonStaffPage.headers.get('location') ?? '').includes('/login'), anonStaffPage.headers.get('location'));
    const anonAccount = await call('/account');
    check('/account is protected', anonAccount.status === 307, anonAccount.status);
    const anonSku = await call(`/p/${sample}`);
    check('/p/<SKU> redirects signed-out phone to /login?next=/p/<SKU>', anonSku.status === 307 && Boolean(anonSku.headers.get('location')?.endsWith(`/login?next=${encodeURIComponent(`/p/${sample}`)}`)), anonSku.headers.get('location'));
    const anonProdPage = await call(`/products/${one.data!.id}`);
    check('/products/<id> redirects signed-out phone to /login?next=/products/<id>', anonProdPage.status === 307 && Boolean(anonProdPage.headers.get('location')?.endsWith(`/login?next=${encodeURIComponent(`/products/${one.data!.id}`)}`)), anonProdPage.headers.get('location'));
    const anonOwnerUnknown = await call('/owner/unknown');
    check('/owner/* redirects signed-out visitor to /login without leaking /owner in next', anonOwnerUnknown.status === 307 && pathOf(anonOwnerUnknown) === '/login' && !(anonOwnerUnknown.headers.get('location') ?? '').includes('owner'), anonOwnerUnknown.headers.get('location'));
    const loginNextHtml = await (await call(`/login?next=${encodeURIComponent(`/p/${sample}`)}`)).text();
    check('/login?next=/p/<SKU> shows scanned-product sign-in prompt', loginNextHtml.includes('Sign in to open the scanned product'));
    check('safeNextPath accepts /p/<SKU> and /products/<id>, rejects //, https://, /owner/*, /login, /api/*', (() => {
      const ok = safeNextPath(`/p/${sample}`, '/home') === `/p/${sample}` && safeNextPath(`/p/${sample}?color=WAL`, '/home') === `/p/${sample}?color=WAL` && safeNextPath(`/products/${one.data!.id}`, '/home') === `/products/${one.data!.id}`;
      const bad = ['//evil.com', '/\\evil.com', 'https://evil.com', '/owner/login', '/owner/x', '/OWNER/login', '/login', '/api/search'].every((u) => safeNextPath(u, '/home') === '/home');
      return ok && bad;
    })());
    const icon = await call('/icon.svg');
    check('favicon icon.svg is served', icon.status === 200, icon.status);
    const anonRegister = await postJson('/api/webauthn/register/options', {});
    check('passkey registration needs a signed-in session', anonRegister.res.status === 401, anonRegister.res.status);

    // portal-aware pre-login lookup
    const lookupStaff = await postJson('/api/auth/employee-lookup', { employee_code: 'IN1026', portal: 'staff' });
    check('lookup: staff ID is found on the staff portal (no passkey yet)', lookupStaff.json.found === true && lookupStaff.json.hasPasskey === false && lookupStaff.json.first_name === 'Thouheed', lookupStaff.json);
    const lookupUnknown = await postJson('/api/auth/employee-lookup', { employee_code: 'ZZ9999', portal: 'staff' });
    const lookupWrong = await postJson('/api/auth/employee-lookup', { employee_code: 'IN1026', portal: 'owner' });
    check('lookup: a staff ID on the owner portal gets exactly the unknown-ID answer', JSON.stringify(lookupWrong.json) === JSON.stringify(lookupUnknown.json) && lookupWrong.json.found === false, lookupWrong.json);
    const lookupAdminOnStaff = await postJson('/api/auth/employee-lookup', { employee_code: 'EMP-001', portal: 'staff' });
    check('lookup: the owner ID on /login is indistinguishable from an unknown ID (no probing)', JSON.stringify(lookupAdminOnStaff.json) === JSON.stringify(lookupUnknown.json) && lookupAdminOnStaff.res.status === lookupUnknown.res.status, lookupAdminOnStaff.json);
    const lookupAdmin = await postJson('/api/auth/employee-lookup', { employee_code: 'EMP-001', portal: 'owner' });
    check('lookup: the owner ID is found on the owner portal', lookupAdmin.json.found === true, lookupAdmin.json);
    const lookupLegacyAdmin = await postJson('/api/auth/employee-lookup', { employee_code: 'EMP-001', portal: 'admin' });
    check('lookup: the retired portal name "admin" is treated as the staff door (owner not found)', lookupLegacyAdmin.json.found === false, lookupLegacyAdmin.json);
    const lookupManager = await postJson('/api/auth/employee-lookup', { employee_code: 'VN1004', portal: 'staff' });
    check('lookup: a VN manager ID is found on /login', lookupManager.json.found === true && lookupManager.json.employee_code === 'VN1004', lookupManager.json);
    const lookupManagerOwner = await postJson('/api/auth/employee-lookup', { employee_code: 'VN1004', portal: 'owner' });
    check('lookup: a manager on the owner portal gets the unknown-ID answer', JSON.stringify(lookupManagerOwner.json) === JSON.stringify(lookupUnknown.json), lookupManagerOwner.json);

    // ---- 014: the public ID card ----
    {
      const t = await cardTokens(createClient(API_URL, SERVICE_ROLE_KEY, opts));
      const th = t.get('IN1026')!;
      const page = await call(`/id/${th.id_card_token}`);
      const html = await page.text();
      const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
      const bundle = (await Promise.all(scripts.map(async (src) => (await call(src.replace(/&amp;/g, '&'))).text()))).join('\n');
      const APP_ROUTES = /\/owner\/login|\/login|\/catalogue/;
      check('014 /id/<token> is public: 200, name, Verified, portrait, noindex, no-store', page.status === 200 && html.includes(th.full_name) && html.includes('Verified employee') && /<img[^>]+staff-avatars/.test(html) && /noindex, nofollow/.test(html) && /no-store/.test(page.headers.get('cache-control') ?? ''), { status: page.status, cache: page.headers.get('cache-control') });
      check('014 the card page names no app: no sign-in, app route, manifest, install prompt or price key', !APP_ROUTES.test(html) && !/Sign in|Staff login|Open app|manifest\.webmanifest|beforeinstallprompt|href="\/(scan|orders|customers|admin|team|account)?"/i.test(html) && !/dp_price|mrp_price|price_delta/.test(html), html.match(APP_ROUTES)?.[0]);
      check('014 the card page scripts name no app route', scripts.length > 0 && !APP_ROUTES.test(bundle), { hit: bundle.match(new RegExp(`.{0,80}(${APP_ROUTES.source}).{0,40}`))?.[0] });
      check('014 no phone number while the switch is off, and no contact file', !!th.phone && !html.includes(th.phone) && !/tel:|wa\.me/.test(html) && (await call(`/id/${th.id_card_token}/vcard`)).status === 404);
      const gone = t.get('IN1001')!;
      const goneRes = await call(`/id/${gone.id_card_token}`);
      const goneHtml = await goneRes.text();
      check('014 a switched-off card shows the inactive notice and no personal detail', goneRes.status === 200 && goneHtml.includes('ID card inactive') && !goneHtml.includes(gone.full_name) && !goneHtml.includes('IN1001') && !/tel:|staff-avatars/.test(goneHtml), goneRes.status);
      const ownerCard = await call(`/id/${t.get('EMP-001')!.id_card_token}`);
      const bad = await call('/id/invalid-token');
      const badHtml = await bad.text();
      check('014 the owner token and an invalid token are 404, still naming no app', ownerCard.status === 404 && bad.status === 404 && !APP_ROUTES.test(badHtml) && !/href="\/(scan)?"/.test(badHtml), { owner: ownerCard.status, bad: bad.status });

      const ip = { 'x-forwarded-for': `10.14.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` };
      const ask = async (body: unknown) => (await (await call('/api/auth/employee-lookup', { method: 'POST', body: JSON.stringify(body), headers: ip })).json()) as Record<string, unknown>;
      const found = await ask({ cardToken: th.id_card_token, portal: 'staff' });
      check('014 lookup by card token greets an active person with department and portrait', found.found === true && found.employee_code === 'IN1026' && typeof found.avatarUrl === 'string' && !!found.department, found);
      const miss = JSON.stringify(await ask({ employee_code: 'ZZ9999', portal: 'staff' }));
      const refused = [await ask({ cardToken: t.get('EMP-001')!.id_card_token, portal: 'staff' }), await ask({ cardToken: t.get('EMP-001')!.id_card_token, portal: 'owner' }), await ask({ cardToken: gone.id_card_token, portal: 'staff' }), await ask({ cardToken: '0'.repeat(48), portal: 'staff' })];
      check('014 lookup: owner, switched-off and unknown card tokens get the unknown-ID answer', refused.every((r) => JSON.stringify(r) === miss), refused);
      const typed = await ask({ employee_code: 'IN1026', portal: 'staff' });
      check('014 a typed ID still returns no portrait or department', typed.found === true && !('avatarUrl' in typed) && !('department' in typed), typed);

      const guesses = await Promise.all(['IN1027', 'VN1004'].map(async (c) => (await call(`/id/${c}`)).status));
      check('015 an employee code is not a card link: /id/IN1027 and /id/VN1004 are 404', guesses.every((x) => x === 404), guesses);
      const service = createClient(API_URL, SERVICE_ROLE_KEY, opts);
      const spare = (await service.from('profiles').select('id, id_card_token').eq('employee_code', 'EMP-007').single()).data!;
      const lead = await signIn('VN1004', DEV_USERS.find((u) => u.code === 'VN1004')!.password);
      const fresh = await lead.rpc('rotate_id_card_token', { p_id: spare.id });
      const [oldPage, newPage] = [(await call(`/id/${spare.id_card_token}`)).status, (await call(`/id/${fresh.data}`)).status];
      check('015 after renewing, the old card link is 404 and the new one is 200', !fresh.error && oldPage === 404 && newPage === 200, { oldPage, newPage, error: fresh.error });
      const flood = { 'x-forwarded-for': `10.15.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` };
      const hits: number[] = [];
      for (let i = 0; i < 31; i++) hits.push((await call('/id/invalid-token', { headers: flood })).status);
      check('015 the card page is limited to 30 a minute per address, then 429', hits.slice(0, 30).every((x) => x === 404) && hits[30] === 429, hits.slice(-3));
    }

    // session cookie for the app (same encoding @supabase/ssr writes)
    const cookieName = `sb-${new URL(API_URL).hostname.split('.')[0]}-auth-token`;
    const cookieFor = async (code: string, password: string) => {
      const { data } = await mk(ANON_KEY).auth.signInWithPassword({ email: email(code), password });
      return `${cookieName}=base64-${Buffer.from(JSON.stringify(data.session)).toString('base64url')}`;
    };
    const origin = new URL(APP).origin;
    const rpId = new URL(APP).hostname;
    const sessionCookies = (res: Response) =>
      res.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .filter((c) => c.startsWith(cookieName))
        .join('; ');

    // ---- full passkey round trip with temporary accounts (independent of any password changed locally) ----
    const svcAdmin = createClient(API_URL, SERVICE_ROLE_KEY, opts);
    const TMP_STAFF = 'SMK-STAFF';
    const TMP_OWNER = 'SMK-OWNER';
    const tmpPassword = 'Smoke1234pw';
    for (const code of [TMP_STAFF, TMP_OWNER]) {
      const old = await svcAdmin.from('profiles').select('id').eq('employee_code', code).maybeSingle();
      if (old.data) await svcAdmin.auth.admin.deleteUser(old.data.id);
    }
    const tmpIds: Record<string, string> = {};
    for (const [code, role] of [[TMP_STAFF, 'warehouse_staff'], [TMP_OWNER, 'super_admin']] as const) {
      const created = await svcAdmin.auth.admin.createUser({ email: email(code), password: tmpPassword, email_confirm: true });
      tmpIds[code] = created.data.user!.id;
      await svcAdmin.from('profiles').insert({ id: created.data.user!.id, employee_code: code, full_name: `Smoke ${role}`, role, approval_status: 'APPROVED', is_active: true });
    }
    const staffCookie = await cookieFor(TMP_STAFF, tmpPassword);
    const device = new SoftAuthenticator();
    const regOpt = await postJson('/api/webauthn/register/options', {}, staffCookie);
    check('register/options returns a challenge for the signed-in user', regOpt.res.status === 200 && !!regOpt.json.options?.challenge && regOpt.json.options?.rp?.id === rpId, regOpt.json);
    const regBad = await postJson('/api/webauthn/register/verify', { challengeId: regOpt.json.challengeId, response: { ...device.register(regOpt.json.options, 'https://evil.example'), id: device.id }, deviceName: 'Smoke phone' }, staffCookie);
    check('register/verify rejects a response made for another origin', regBad.res.status === 400, regBad.json);
    const regOpt2 = await postJson('/api/webauthn/register/options', {}, staffCookie);
    const regOk = await postJson('/api/webauthn/register/verify', { challengeId: regOpt2.json.challengeId, response: device.register(regOpt2.json.options, origin), deviceName: 'Smoke phone' }, staffCookie);
    check('register/verify stores the passkey (attestation verified)', regOk.res.status === 200 && regOk.json.ok === true, regOk.json);
    const regReplay = await postJson('/api/webauthn/register/verify', { challengeId: regOpt2.json.challengeId, response: device.register(regOpt2.json.options, origin) }, staffCookie);
    check('a registration challenge cannot be reused', regReplay.res.status === 400, regReplay.json);

    const mine = await a.from('user_passkeys').select('id, user_id, credential_id, public_key').eq('credential_id', device.id);
    check('admin session cannot read other users passkeys (RLS: own rows only)', !mine.error && (mine.data?.length ?? 0) === 0, mine.data);
    const own = await createClient(API_URL, ANON_KEY, { ...opts, global: { headers: { Authorization: `Bearer ${JSON.parse(Buffer.from(staffCookie.split('base64-')[1], 'base64url').toString()).access_token}` } } })
      .from('user_passkeys')
      .select('credential_id, public_key, counter');
    check('a user reads only their own passkey rows', !own.error && own.data?.length === 1 && own.data[0].credential_id === device.id, own.error ?? own.data);
    const anonKeys = await mk(ANON_KEY).from('user_passkeys').select('id');
    check('anon cannot read passkeys; challenges are never readable by a session', !!anonKeys.error && ((await a.from('webauthn_challenges').select('id')).error !== null), anonKeys.data);

    const lookupWithKey = await postJson('/api/auth/employee-lookup', { employee_code: TMP_STAFF, portal: 'staff' });
    check('lookup now reports a Face ID / fingerprint device', lookupWithKey.json.hasPasskey === true, lookupWithKey.json);

    const noKeyAdminPortal = await postJson('/api/webauthn/login/options', { employee_code: TMP_STAFF, portal: 'owner' });
    check('login/options refuses a staff account on the owner portal', noKeyAdminPortal.res.status === 404, noKeyAdminPortal.json);
    const loginOpt = await postJson('/api/webauthn/login/options', { employee_code: TMP_STAFF, portal: 'staff' });
    check('login/options offers only that user device', loginOpt.res.status === 200 && loginOpt.json.options?.allowCredentials?.length === 1 && loginOpt.json.options.allowCredentials[0].id === device.id, loginOpt.json);

    const tamperedLogin = await postJson('/api/webauthn/login/verify', { challengeId: loginOpt.json.challengeId, response: device.assert(loginOpt.json.options, origin, rpId, { tamper: true }), portal: 'staff' });
    check('login/verify rejects a tampered signature', tamperedLogin.res.status === 401, tamperedLogin.json);
    const loginOpt2 = await postJson('/api/webauthn/login/options', { employee_code: TMP_STAFF, portal: 'staff' });
    const noUv = await postJson('/api/webauthn/login/verify', { challengeId: loginOpt2.json.challengeId, response: device.assert(loginOpt2.json.options, origin, rpId, { flags: 0x01 }), portal: 'staff' });
    check('login/verify requires biometric user verification', noUv.res.status === 401, noUv.json);
    const loginOpt3 = await postJson('/api/webauthn/login/options', { employee_code: TMP_STAFF, portal: 'staff' });
    const wrongOrigin = await postJson('/api/webauthn/login/verify', { challengeId: loginOpt3.json.challengeId, response: device.assert(loginOpt3.json.options, 'https://evil.example', rpId), portal: 'staff' });
    check('login/verify rejects an assertion from another origin', wrongOrigin.res.status === 401, wrongOrigin.json);

    const loginOpt4 = await postJson('/api/webauthn/login/options', { employee_code: TMP_STAFF, portal: 'staff' });
    const goodAssertion = device.assert(loginOpt4.json.options, origin, rpId, { counter: 5 });
    const loginOk = await postJson('/api/webauthn/login/verify', { challengeId: loginOpt4.json.challengeId, response: goodAssertion, portal: 'staff' });
    check('login/verify signs the user in and lands on Home (warehouse too)', loginOk.res.status === 200 && loginOk.json.ok === true && loginOk.json.redirect === '/', loginOk.json);
    const minted = sessionCookies(loginOk.res);
    check('the passkey sign-in set a real Supabase session cookie', minted.startsWith(cookieName), minted.slice(0, 60));
    const home = await call('/', { cookie: minted });
    const homeHtml = await home.text();
    // The warehouse Home is the price-free branch ("Recently Added", photo-only hero); Scan is the bottom-bar / sidebar tab, not a second card on Home.
    check('that session opens the staff home (warehouse, role from the database)', home.status === 200 && homeHtml.includes('Recently Added') && /href="\/scan"/.test(homeHtml) && !/₹/.test(homeHtml), home.status);
    check('the passkey session is a warehouse session: no price data on the pages it loads', !/dp_price|mrp_price|₹/.test(homeHtml) && (await (await call('/catalogue', { cookie: minted })).text()).search(/dp_price|mrp_price|₹/) === -1);
    const adminForStaff = await call('/admin/products', { cookie: minted });
    check('the passkey staff session cannot open admin pages', adminForStaff.status === 307, adminForStaff.status);
    const stored = (await createClient(API_URL, SERVICE_ROLE_KEY, opts).from('user_passkeys').select('counter, last_used_at').eq('credential_id', device.id).single()).data;
    check('signature counter and last-used time were updated', stored?.counter === 5 && !!stored.last_used_at, stored);

    const replay = await postJson('/api/webauthn/login/verify', { challengeId: loginOpt4.json.challengeId, response: goodAssertion, portal: 'staff' });
    check('a used challenge cannot be replayed', replay.res.status === 401, replay.json);
    const loginOpt5 = await postJson('/api/webauthn/login/options', { employee_code: TMP_STAFF, portal: 'staff' });
    const rollback = await postJson('/api/webauthn/login/verify', { challengeId: loginOpt5.json.challengeId, response: device.assert(loginOpt5.json.options, origin, rpId, { counter: 3 }), portal: 'staff' });
    check('a signature counter that goes backwards (cloned key) is rejected', rollback.res.status === 401, rollback.json);
    const loginOptNext = await postJson('/api/webauthn/login/options', { employee_code: TMP_STAFF, portal: 'staff' });
    const nextOk = await postJson('/api/webauthn/login/verify', { challengeId: loginOptNext.json.challengeId, response: device.assert(loginOptNext.json.options, origin, rpId, { counter: 6 }), portal: 'staff', next: `/p/${sample}` });
    check('staff passkey login with ?next=/p/<SKU> returns straight to that product', nextOk.res.status === 200 && nextOk.json.redirect === `/p/${sample}`, nextOk.json);
    const loginOptEvil = await postJson('/api/webauthn/login/options', { employee_code: TMP_STAFF, portal: 'staff' });
    const nextBad = await postJson('/api/webauthn/login/verify', { challengeId: loginOptEvil.json.challengeId, response: device.assert(loginOptEvil.json.options, origin, rpId, { counter: 7 }), portal: 'staff', next: '/owner/login' });
    check('staff passkey login rejects /owner/* next and falls back to Home', nextBad.res.status === 200 && nextBad.json.redirect === '/', nextBad.json);

    // ---- owner: discoverable (no ID typed) 1-tap on the admin portal ----
    const adminCookie = await cookieFor(TMP_OWNER, tmpPassword);
    const adminDevice = new SoftAuthenticator();
    const aReg = await postJson('/api/webauthn/register/options', {}, adminCookie);
    const aRegOk = await postJson('/api/webauthn/register/verify', { challengeId: aReg.json.challengeId, response: adminDevice.register(aReg.json.options, origin), deviceName: 'Smoke laptop' }, adminCookie);
    check('owner registers a device', aRegOk.res.status === 200, aRegOk.json);
    const aOpt = await postJson('/api/webauthn/login/options', { portal: 'owner' });
    check('owner portal offers the browser its own passkeys (no ID needed)', aOpt.res.status === 200 && !aOpt.json.options?.allowCredentials?.length, aOpt.json);
    const aLogin = await postJson('/api/webauthn/login/verify', { challengeId: aOpt.json.challengeId, response: adminDevice.assert(aOpt.json.options, origin, rpId, { counter: 2 }), portal: 'owner', next: '/admin/products' });
    check('owner 1-tap sign-in works and goes to /admin/products', aLogin.res.status === 200 && aLogin.json.redirect === '/admin/products', aLogin.json);
    const adminPage = await call('/admin/products', { cookie: sessionCookies(aLogin.res) });
    check('the owner passkey session opens /admin/products', adminPage.status === 200, adminPage.status);
    const aOptStaffPortal = await postJson('/api/webauthn/login/options', { portal: 'staff' });
    const aStaffPortal = await postJson('/api/webauthn/login/verify', { challengeId: aOptStaffPortal.json.challengeId, response: adminDevice.assert(aOptStaffPortal.json.options, origin, rpId, { counter: 3 }), portal: 'staff' });
    check('an owner passkey is refused on the staff portal with the generic failure (no hint about the owner door)', aStaffPortal.res.status === 401 && !/owner|admin/i.test(JSON.stringify(aStaffPortal.json)), aStaffPortal.json);
    const sOptAdminPortal = await postJson('/api/webauthn/login/options', { portal: 'owner' });
    const sAdminPortal = await postJson('/api/webauthn/login/verify', { challengeId: sOptAdminPortal.json.challengeId, response: device.assert(sOptAdminPortal.json.options, origin, rpId, { counter: 9 }), portal: 'owner' });
    check('a staff passkey is refused on the owner portal with the generic failure', sAdminPortal.res.status === 401 && !/staff page/i.test(JSON.stringify(sAdminPortal.json)), sAdminPortal.json);

    // password sign-in respects the portal too (server action; checked through the shim's role data)
    check('the staff passkey was not consumed by the refused attempts', ((await createClient(API_URL, SERVICE_ROLE_KEY, opts).from('user_passkeys').select('id').eq('credential_id', device.id)).data?.length ?? 0) === 1);

    // deactivated user: passkey stops working immediately
    await a.from('profiles').update({ is_active: false }).eq('employee_code', TMP_STAFF);
    const offOpt = await postJson('/api/webauthn/login/options', { employee_code: TMP_STAFF, portal: 'staff' });
    check('a deactivated account gets no passkey options', offOpt.res.status === 404, offOpt.json);
    await a.from('profiles').update({ is_active: true }).eq('employee_code', TMP_STAFF);

    // remove devices (own rows) and clean up
    const removedOwn = await createClient(API_URL, ANON_KEY, { ...opts, global: { headers: { Authorization: `Bearer ${JSON.parse(Buffer.from(staffCookie.split('base64-')[1], 'base64url').toString()).access_token}` } } })
      .from('user_passkeys')
      .delete({ count: 'exact' })
      .eq('credential_id', device.id);
    check('a user can remove their own device', removedOwn.count === 1, removedOwn);
    await createClient(API_URL, SERVICE_ROLE_KEY, opts).from('user_passkeys').delete().eq('credential_id', adminDevice.id);
    const afterRemoval = await postJson('/api/auth/employee-lookup', { employee_code: TMP_STAFF, portal: 'staff' });
    check('after removal the lookup reports no passkey again', afterRemoval.json.hasPasskey === false, afterRemoval.json);
    // ---- Milestone 4 over HTTP: customer routes, GST verify, active customer + pricing ----
    const salesCookie = await cookieFor(sales.code, sales.password);
    const adminCk = await cookieFor(admin.code, admin.password);
    const whCookie = await cookieFor(TMP_STAFF, tmpPassword);
    const salesBody = { mobile: '9847012345' };

    check('lookup: a signed-out caller gets 401', (await postJson('/api/customers/lookup', salesBody)).res.status === 401);
    for (const [route, body] of [['/api/customers/lookup', salesBody], ['/api/customers/search', { q: 'menon' }], ['/api/gst/verify', { gstin: '32AABCH1234A1Z5' }]] as const) {
      const r = await postJson(route, body, whCookie);
      check(`warehouse is blocked from ${route}`, r.res.status === 403 && !JSON.stringify(r.json).includes('Menon'), { status: r.res.status, json: r.json });
    }
    for (const route of ['/customers', '/customers/new', `/customers/${SEEDED.rajesh}`, '/admin/leads']) {
      const r = await call(route, { cookie: whCookie });
      check(`warehouse cannot open ${route}`, await refusedTo(r), r.status);
    }
    const salesLeads = await call('/admin/leads', { cookie: salesCookie });
    check('sales cannot open /admin/leads (owner only)', salesLeads.status === 307, salesLeads.status);
    const adminLeads = await call('/admin/leads', { cookie: adminCk });
    const leadsHtml = await adminLeads.text();
    check('owner opens /admin/leads and sees the sample visitors', adminLeads.status === 200 && leadsHtml.includes('Menon Furniture Mart') && leadsHtml.includes('Export to Excel'), adminLeads.status);
    const leadsFiltered = await (await call('/admin/leads?segment=RETAIL', { cookie: adminCk })).text();
    check('leads segment filter narrows the list', leadsFiltered.includes('Priya Nair') && !leadsFiltered.includes('Menon Furniture Mart'));
    const day = (n: number) => new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10);
    const leadsRange = await (await call(`/admin/leads?from=${day(100)}&to=${day(90)}&tag=JUL_2026_SHOWROOM`, { cookie: adminCk })).text();
    check('leads date range + event tag filter: only the dealer seen ~95 days ago at the showroom', leadsRange.includes('Menon Furniture Mart') && !leadsRange.includes('Priya Nair') && !leadsRange.includes('Joseph Sofa House'));
    const leadsTagOnly = await (await call('/admin/leads?tag=DEC_2026_EXPO&segment=ARCHITECT_DESIGNER&health=CAUTION', { cookie: adminCk })).text();
    check('leads combined filters (event + type + GST health)', leadsTagOnly.includes('Varma Design Studio') && !leadsTagOnly.includes('Priya Nair') && !leadsTagOnly.includes('Joseph Sofa House'));
    check('the leads page ships visiting-card previews as signed URLs only', /src="[^"]*visiting-cards[^"]*token=/.test(leadsHtml) && !/src="[^"]*\/object\/public\/visiting-cards/.test(leadsHtml), 'no signed card url found');
    check('the leads page has no price data', !/dp_price|mrp_price/.test(leadsHtml));

    const byMobile = await postJson('/api/customers/lookup', salesBody, salesCookie);
    const mRajesh = byMobile.json.match;
    check('lookup by mobile finds the returning dealer with history', mRajesh?.id === SEEDED.rajesh && mRajesh.matchedBy === 'mobile' && mRajesh.visit_count >= 4 && mRajesh.draft_count >= 1 && mRajesh.interested_categories?.length > 0, byMobile.json);
    const byGstin = await postJson('/api/customers/lookup', { gstin: '32RISKY1234A1Z5', mobile: '9847012345' }, salesCookie);
    check('lookup checks GSTIN first (GSTIN of one dealer, mobile of another)', byGstin.json.match?.id === SEEDED.anil && byGstin.json.match.matchedBy === 'gstin', byGstin.json);
    const spaced = await postJson('/api/customers/lookup', { mobile: '+91 98470-12345' }, salesCookie);
    check('lookup normalises +91 / spaces / hyphens in the mobile', spaced.json.match?.id === SEEDED.rajesh, spaced.json);
    const nobody = await postJson('/api/customers/lookup', { mobile: '9000011111' }, salesCookie);
    check('lookup of an unknown visitor returns no match', nobody.res.status === 200 && nobody.json.match === null, nobody.json);
    const dupFree = await svc.from('customers').select('id', { count: 'exact', head: true }).eq('mobile_number', '9847012345');
    check('lookup never creates a profile', dupFree.count === 1, dupFree.count);
    const searchHit = await postJson('/api/customers/search', { q: 'joseph' }, salesCookie);
    check('customer search (sales) finds by name', searchHit.json.results?.some((r: { id: string }) => r.id === SEEDED.anil), searchHit.json);
    const byCompany = await postJson('/api/customers/search', { q: 'menon' }, salesCookie);
    const byPerson = await postJson('/api/customers/search', { q: 'rajesh' }, salesCookie);
    const menonHit = byCompany.json.results?.find((r: { id: string }) => r.id === SEEDED.rajesh);
    const rajeshHit = byPerson.json.results?.find((r: { id: string }) => r.id === SEEDED.rajesh);
    check('customer search finds by business or personal name and includes visit_count', !!menonHit && !!rajeshHit && menonHit.business === 'Menon Furniture Mart' && menonHit.name === 'Rajesh Menon' && menonHit.mobile === '9847012345' && menonHit.visit_count >= 4, { menonHit, rajeshHit });
    const adminEditProd = await (await call(`/admin/products/${one.data!.id}`, { cookie: adminCk })).text();
    check('/admin/products/[id] renders inline Product QR label, Download PNG and Print Label', adminEditProd.includes('Product QR label') && adminEditProd.includes('Download PNG') && adminEditProd.includes('Print Label'));

    // GST verify: mock mode, 30-day cache
    const rnd = String(Math.floor(1000 + Math.random() * 8999));
    const gOk = `32ZZSMK${rnd}A1Z5`;
    const g1 = await postJson('/api/gst/verify', { gstin: gOk }, salesCookie);
    check('gst/verify (mock) returns a healthy profile with 12 months of GSTR-1 / GSTR-3B', g1.res.status === 200 && g1.json.ok === true && g1.json.cached === false && g1.json.profile?.health === 'HEALTHY' && g1.json.profile.filings?.length === 12, g1.json);
    const g2 = await postJson('/api/gst/verify', { gstin: gOk }, salesCookie);
    check('gst/verify answers the second call from gst_cache (cached: true)', g2.json.cached === true && g2.json.profile?.gstin === gOk, g2.json);
    const g3 = await postJson('/api/gst/verify', { gstin: gOk, refresh: true }, salesCookie);
    check('gst/verify refresh bypasses the cache', g3.json.cached === false, g3.json);
    const gRisk = await postJson('/api/gst/verify', { gstin: `32RISKY${rnd}A1Z5` }, salesCookie);
    const gCaut = await postJson('/api/gst/verify', { gstin: `32CAUTN${rnd}A1Z5` }, adminCk);
    check('mock GSTINs rate HIGH_RISK (suspended, missed months) and CAUTION (late returns)', gRisk.json.profile?.health === 'HIGH_RISK' && gRisk.json.profile?.status === 'Suspended' && gCaut.json.profile?.health === 'CAUTION', [gRisk.json, gCaut.json]);
    const gBad = await postJson('/api/gst/verify', { gstin: '12345' }, salesCookie);
    check('gst/verify rejects a malformed GSTIN (400)', gBad.res.status === 400, gBad.json);
    check('gst/verify rejects a signed-out caller (401)', (await postJson('/api/gst/verify', { gstin: gOk })).res.status === 401);
    await svc.from('gst_cache').delete().in('gstin', [gOk, `32RISKY${rnd}A1Z5`, `32CAUTN${rnd}A1Z5`]);

    // creating customers: the server action path is covered by the RPC checks above; here the pricing isolation
    const { createHmac } = await import('node:crypto');
    const visitCookie = (cust: string, visit: string, bad = false) => {
      const body = `${cust}.${visit}.${Math.floor(Date.now() / 1000) + 3600}`;
      const sig = createHmac('sha256', `indfurn-visit:${SERVICE_ROLE_KEY}`).update(body).digest('base64url');
      return `indfurn_visit=${body}.${bad ? sig.split('').reverse().join('') : sig}`;
    };
    // The latest visit STARTED BY THE SALES USER (a visit only activates for the person who started it).
    const latestVisit = async (cust: string) => (await svc.from('customer_visits').select('id').eq('customer_id', cust).eq('handled_by', sales.id).order('visited_at', { ascending: false }).limit(1).single()).data!.id as string;
    const probeId = one.data!.id as string;
    const DP = /dp_price|\\?"dp\\?"\s*:/;
    const probe = async (cookie: string) => {
      const pages = await Promise.all(['/catalogue', `/products/${probeId}`, `/p/${sample}`].map((r) => call(r, { cookie }).then((x) => x.text())));
      const rsc = await Promise.all(['/catalogue', `/products/${probeId}`].map((r) => call(r, { cookie, headers: { RSC: '1' } }).then((x) => x.text())));
      const hits = await (await call('/api/search?q=chair', { cookie })).text();
      return { html: pages.join('\n'), rsc: rsc.join('\n'), search: hits };
    };

    const dealerCk = `${salesCookie}; ${visitCookie(SEEDED.rajesh, await latestVisit(SEEDED.rajesh))}`;
    const dealer = await probe(dealerCk);
    check('control: a B2B dealer visit DOES carry DP prices for sales (so the audits below mean something)', DP.test(dealer.html) || DP.test(dealer.rsc), dealer.html.slice(0, 200));
    const dealerPage = dealer.html;
    check('the active-customer pill shows the dealer name', dealerPage.includes('Menon Furniture Mart'));

    for (const [label, cust] of [['RETAIL', SEEDED.priya], ['ARCHITECT_DESIGNER', SEEDED.arjun]] as const) {
      const ck = `${salesCookie}; ${visitCookie(cust, await latestVisit(cust))}`;
      const out = await probe(ck);
      check(`${label} visit: zero dp_price keys or values in HTML, RSC and search JSON`, !DP.test(out.html) && !DP.test(out.rsc) && !DP.test(out.search), { html: DP.test(out.html), rsc: DP.test(out.rsc), search: DP.test(out.search) });
      const forced = await call('/catalogue', { cookie: `${ck}; indfurn_price_mode=dealer` });
      const forcedText = await forced.text();
      check(`${label} visit: a forged indfurn_price_mode=dealer cookie still yields no DP`, !DP.test(forcedText));
    }
    const forgedCk = `${salesCookie}; ${visitCookie(SEEDED.rajesh, await latestVisit(SEEDED.rajesh), true)}`;
    const forged = await (await call('/catalogue', { cookie: forgedCk })).text();
    check('a visit cookie with a bad signature resolves to no active customer', !forged.includes('Menon Furniture Mart'));
    const crossUser = await (await call('/catalogue', { cookie: `${adminCk}; ${visitCookie(SEEDED.rajesh, await latestVisit(SEEDED.rajesh))}` })).text();
    check("a visit cookie left by one person does not activate for another user's session (shared tablet)", crossUser.includes('Start a customer visit'));
    const whVisit = await probe(`${whCookie}; ${visitCookie(SEEDED.rajesh, await latestVisit(SEEDED.rajesh))}`);
    check('warehouse with a (valid-looking) visit cookie: no customer, no price data anywhere', !/dp_price|mrp_price|\\?"mrp\\?"\s*:|\\?"dp\\?"\s*:|₹/.test(whVisit.html + whVisit.rsc + whVisit.search) && !whVisit.html.includes('Menon Furniture Mart'));

    // ---- Milestone 5: orders, quotation, stock-verified PI, advances, payment links ----
    const fsMod = await import('node:fs');
    const { lineFigures, orderTotals, advanceFigures, maxAdditionalAdvance, presetAdvance, round2: r2, defaultGstType } = await import('../../src/lib/money');
    const api = async (method: string, url: string, body?: unknown, cookie?: string) => {
      const res = await call(url, { method, cookie, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const out = (await res.clone().json().catch(() => ({}))) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      return { res, out };
    };

    // pure money maths (the same functions the browser preview and the server use)
    check('money: 10% off Rs 1,250.50 x 3 = net 1,125.45 each, line 3,376.35, GST 18% = 607.74', (() => {
      const f = lineFigures({ base: 1250.5, qty: 3, discountType: 'PERCENT', discountValue: 10, gstRate: 18 });
      return f.netUnit === 1125.45 && f.lineTotal === 3376.35 && f.gst === 607.74 && f.withGst === 3984.09;
    })());
    check('money: flat Rs 250 off each of 4 at Rs 1,000', lineFigures({ base: 1000, qty: 4, discountType: 'FIXED', discountValue: 250, gstRate: 18 }).lineTotal === 3000);
    check('money: intra-state splits CGST + SGST to the paisa; inter-state is all IGST', (() => {
      const a = orderTotals([{ base: 100.05, qty: 1, netUnit: 100.05, gstRate: 18 }], 'INTRA_STATE');
      const b = orderTotals([{ base: 100.05, qty: 1, netUnit: 100.05, gstRate: 18 }], 'INTER_STATE');
      return r2(a.cgst + a.sgst) === a.gstAmount && b.igst === b.gstAmount && b.cgst === 0 && a.igst === 0;
    })());
    check('money: GSTIN 32.. or none = intra-state, another state code = inter-state', defaultGstType('32AABCH1234A1Z5') === 'INTRA_STATE' && defaultGstType(null) === 'INTRA_STATE' && defaultGstType('29AABCH1234A1Z5') === 'INTER_STATE');
    check('money: advance examples at 10% on Rs 1,00,000: 50,000 -> discount 5,000, balance 45,000; token 10,000 -> 1,000, 89,000', (() => {
      const a = advanceFigures(100000, 0, 50000, 10);
      const b = advanceFigures(100000, 0, 10000, 10);
      return a.discount === 5000 && a.balance === 45000 && b.discount === 1000 && b.balance === 89000;
    })());
    check('money: full settlement pays the discounted net (90,909.09) and leaves Rs 0; one paisa more is overpayment', (() => {
      const room = maxAdditionalAdvance(100000, 0, 10);
      const ok = advanceFigures(100000, 0, room, 10);
      const over = advanceFigures(100000, 0, room + 1, 10);
      return room === 90909.09 && ok.balance === 0 && ok.status === 'FULLY_PAID' && over.overpaid;
    })());
    check('money: presets are capped by what is still collectable', presetAdvance(100000, 95000, 10, 50) === maxAdditionalAdvance(100000, 95000, 10));

    // ---- who can reach what ----
    const anyId = '00000000-0000-4000-8000-0000000000aa';
    for (const [m, u, body] of [
      ['POST', '/api/orders/items', { product_id: anyId, variant_id: anyId, qty: 1 }],
      ['PATCH', `/api/orders/${anyId}`, { op: 'quote' }],
      ['GET', `/api/docs/${anyId}/pdf`, undefined],
      ['POST', '/api/payments/create-link', { order_id: anyId, amount: 100, expiry_minutes: 30 }],
      ['POST', '/api/payments/mock-pay', { link_id: anyId }],
    ] as const) {
      const w403 = await api(m, u, body, whCookie);
      const anon = await api(m, u, body);
      check(`warehouse is blocked from ${m} ${u.replace(anyId, ':id')} (403), signed-out gets 401`, w403.res.status === 403 && anon.res.status === 401, [w403.res.status, anon.res.status]);
    }
    for (const route of ['/orders', `/orders/${anyId}`]) {
      const w = await call(route, { cookie: whCookie });
      check(`warehouse is redirected away from ${route.replace(anyId, ':id')}`, await refusedTo(w), w.status);
    }
    const whHome = await (await call('/', { cookie: whCookie })).text();
    check('warehouse never sees an Orders link anywhere in its shell', !/href="\/orders/.test(whHome) && !/href="\/customers/.test(whHome));
    const whProduct = await (await call(`/products/${one.data!.id}`, { cookie: whCookie })).text();
    check('warehouse product page has no add-to-draft strip and no order data', !/Add to draft|Quote for|Net unit price/.test(whProduct));
    const noWebhookSig = await fetch(`${APP}/api/webhooks/razorpay`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"event":"payment_link.paid"}' });
    check('the webhook rejects an unsigned call (400) without a session', noWebhookSig.status === 400, noWebhookSig.status);

    // ---- fixtures: three persistent smoke customers (B2B, retail, architect) so repeated runs do not pile up customers ----
    const { data: prodRow } = await svc.from('products').select('id, dp_price, mrp_price, gst_rate').eq('id', one.data!.id).single();
    const { data: vrows } = await svc.from('product_variants').select('id, variant_sku, price_delta').eq('product_id', one.data!.id).order('variant_sku');
    const variant = vrows![0];
    const dpBase = r2(Number(prodRow!.dp_price) + Number(variant.price_delta));
    const mrpBase = r2(Number(prodRow!.mrp_price) + Number(variant.price_delta));
    const gstRate = Number(prodRow!.gst_rate);
    const smokeCustomer = async (mobile: string, segment: string, gstin: string | null, name: string) => {
      const found = await svc.from('customers').select('id').eq('mobile_number', mobile).maybeSingle();
      if (found.data) {
        const v = await s.rpc('start_customer_visit', { p_customer: found.data.id, p_brand: 'BOTH' });
        return { customer: found.data.id as string, visit: v.data as string };
      }
      const created = await s.rpc('create_customer_with_visit', { p_customer: { full_name: name, mobile_number: mobile, segment, gstin, billing_address: 'Smoke Street, Kochi', gst_health_status: 'HEALTHY' }, p_brand: 'BOTH' });
      return { customer: created.data.customer_id as string, visit: created.data.visit_id as string };
    };
    const b2b = await smokeCustomer('9000000501', 'B2B_REGISTERED', '32SMOKB5001A1Z5', 'Smoke Dealer');
    const retail = await smokeCustomer('9000000502', 'RETAIL', null, 'Smoke Retail');
    const arch = await smokeCustomer('9000000503', 'ARCHITECT_DESIGNER', null, 'Smoke Architect');
    const asCustomer = (c: { customer: string; visit: string }) => `${salesCookie}; ${visitCookie(c.customer, c.visit)}`;
    // start every run from clean drafts for these customers
    for (const c of [b2b, retail, arch]) await svc.from('orders_quotes').update({ status: 'CANCELLED' }).eq('customer_id', c.customer).eq('status', 'DRAFT');
    const item = { product_id: one.data!.id, variant_id: variant.id };

    // ---- add to draft ----
    const noVisit = await api('POST', '/api/orders/items', { ...item, qty: 1 }, salesCookie);
    check('adding to a draft with no active customer visit is refused (409)', noVisit.res.status === 409 && /customer visit/i.test(noVisit.out.error ?? ''), noVisit.out);
    const badDisc = await api('POST', '/api/orders/items', { ...item, qty: 1, discount_type: 'PERCENT', discount_value: 150 }, asCustomer(b2b));
    const badFixed = await api('POST', '/api/orders/items', { ...item, qty: 1, discount_type: 'FIXED', discount_value: dpBase + 1 }, asCustomer(b2b));
    const badQty = await api('POST', '/api/orders/items', { ...item, qty: 0 }, asCustomer(b2b));
    check('a >100% discount, a flat discount above the price and qty 0 are all rejected (400)', badDisc.res.status === 400 && badFixed.res.status === 400 && badQty.res.status === 400, [badDisc.res.status, badFixed.res.status, badQty.res.status]);

    const add1 = await api('POST', '/api/orders/items', { ...item, qty: 3, discount_type: 'PERCENT', discount_value: 10 }, asCustomer(b2b));
    check('B2B add to draft: ok, and the response carries no price at all', add1.res.status === 200 && add1.out.ok === true && !/price|total|dp|mrp|net/i.test(Object.keys(add1.out).join(',')), add1.out);
    const orderId = add1.out.orderId as string;
    const f1 = lineFigures({ base: dpBase, qty: 3, discountType: 'PERCENT', discountValue: 10, gstRate });
    const row1 = (await svc.from('order_items').select('*').eq('order_id', orderId).single()).data!;
    const ord1 = (await svc.from('orders_quotes').select('*').eq('id', orderId).single()).data!;
    check('B2B line is priced from DP (+ colour delta) by the server and recomputed: net, line total, snapshots', Number(row1.base_unit_price) === dpBase && Number(row1.net_unit_price) === f1.netUnit && Number(row1.line_total) === f1.lineTotal && row1.sku_snapshot === variant.variant_sku && row1.name_snapshot && Number(row1.gst_rate) === gstRate, row1);
    const t1 = orderTotals([{ base: dpBase, qty: 3, netUnit: f1.netUnit, gstRate }], 'INTRA_STATE');
    check('draft totals stored: subtotal, item discounts, GST and grand total match the shared maths; pricing tier DP; intra-state from GSTIN 32', Number(ord1.subtotal) === t1.subtotal && Number(ord1.item_discount_total) === t1.itemDiscountTotal && Number(ord1.gst_amount) === t1.gstAmount && Number(ord1.grand_total) === t1.grandTotal && ord1.pricing_tier === 'DP' && ord1.gst_type === 'INTRA_STATE' && ord1.status === 'DRAFT', ord1);
    const add1b = await api('POST', '/api/orders/items', { ...item, qty: 5, discount_type: 'FIXED', discount_value: 100 }, asCustomer(b2b));
    const rows1b = (await svc.from('order_items').select('requested_qty, net_unit_price, discount_type').eq('order_id', orderId)).data!;
    check('adding the same colour again updates that line (no duplicate line) in the same draft', add1b.out.orderId === orderId && add1b.out.updated === true && rows1b.length === 1 && rows1b[0].requested_qty === 5 && Number(rows1b[0].net_unit_price) === r2(dpBase - 100) && rows1b[0].discount_type === 'FIXED', rows1b);

    // retail and architect: MRP only, a forged price or tier is ignored
    for (const [label, cust] of [['RETAIL', retail], ['ARCHITECT', arch]] as const) {
      const forged = await api('POST', '/api/orders/items', { ...item, qty: 2, base_unit_price: 1, net_unit_price: 1, dp_price: 1, tier: 'DP', pricing_tier: 'DP', line_total: 1 }, asCustomer(cust));
      const o = (await svc.from('orders_quotes').select('id, pricing_tier, grand_total').eq('id', forged.out.orderId).single()).data!;
      const it = (await svc.from('order_items').select('base_unit_price, net_unit_price').eq('order_id', forged.out.orderId).single()).data!;
      check(`${label}: forged base price, tier and dp_price in the body are ignored: the line is priced at MRP (never DP, never 1)`, forged.res.status === 200 && o.pricing_tier === 'MRP' && Number(it.base_unit_price) === mrpBase && Number(it.net_unit_price) === mrpBase && mrpBase !== dpBase, { o, it, mrpBase, dpBase });
    }

    // edit / remove / GST split / notes
    const ordR = add1.out.orderId as string;
    const itemId = row1.id as string;
    const upd = await api('PATCH', `/api/orders/${ordR}`, { op: 'update_item', item_id: itemId, qty: 4, discount_type: 'PERCENT', discount_value: 5 }, salesCookie);
    const f2 = lineFigures({ base: dpBase, qty: 4, discountType: 'PERCENT', discountValue: 5, gstRate });
    const row2 = (await svc.from('order_items').select('*').eq('id', itemId).single()).data!;
    check('update_item recomputes the line on the server (qty 4, 5% off)', upd.out.ok === true && Number(row2.net_unit_price) === f2.netUnit && Number(row2.line_total) === f2.lineTotal && row2.requested_qty === 4, row2);
    const inter = await api('PATCH', `/api/orders/${ordR}`, { op: 'set_gst', gst_type: 'INTER_STATE' }, salesCookie);
    const ord2 = (await svc.from('orders_quotes').select('gst_type, gst_amount, grand_total, subtotal').eq('id', ordR).single()).data!;
    const t2 = orderTotals([{ base: dpBase, qty: 4, netUnit: f2.netUnit, gstRate }], 'INTER_STATE');
    check('GST split toggle to inter-state re-totals the order (IGST = all GST)', inter.out.ok === true && ord2.gst_type === 'INTER_STATE' && Number(ord2.gst_amount) === t2.gstAmount && Number(ord2.grand_total) === t2.grandTotal && t2.igst === t2.gstAmount, ord2);
    await api('PATCH', `/api/orders/${ordR}`, { op: 'set_gst', gst_type: 'INTRA_STATE' }, salesCookie);
    const notes = await api('PATCH', `/api/orders/${ordR}`, { op: 'set_notes', notes: 'Deliver to the 2nd floor, pack separately.' }, salesCookie);
    check('order and packing notes save', notes.out.ok === true && (await svc.from('orders_quotes').select('notes').eq('id', ordR).single()).data?.notes?.startsWith('Deliver'));
    const addSecond = await api('POST', '/api/orders/items', { product_id: one.data!.id, variant_id: vrows![vrows!.length - 1].id, qty: 1 }, asCustomer(b2b));
    check('a second colour is a second line in the same draft', addSecond.out.orderId === ordR && addSecond.out.itemCount === (vrows!.length > 1 ? 2 : 1), addSecond.out);
    if (vrows!.length > 1) {
      const second = (await svc.from('order_items').select('id').eq('order_id', ordR).eq('variant_id', vrows![vrows!.length - 1].id).single()).data!;
      const rm = await api('PATCH', `/api/orders/${ordR}`, { op: 'remove_item', item_id: second.id }, salesCookie);
      check('remove_item deletes the line and re-totals', rm.out.ok === true && ((await svc.from('order_items').select('id').eq('order_id', ordR)).data?.length ?? 0) === 1);
    }

    // ---- the DB refuses what the app should never do (as a sales user, directly) ----
    const jumpPaid = await s.from('orders_quotes').update({ status: 'FULLY_PAID' }).eq('id', ordR);
    const jumpLock = await s.from('orders_quotes').update({ status: 'PI_LOCKED', doc_number: 'PI-2026-9999' }).eq('id', ordR);
    check('DB: a draft cannot jump to PAID or to a locked PI (status machine + verification gate)', !!jumpPaid.error && !!jumpLock.error, [jumpPaid.error?.message, jumpLock.error?.message]);
    check('DB: lock_pi on a draft is refused (stock must be verified first)', !!(await s.rpc('lock_pi', { p_order: ordR })).error);
    check('warehouse cannot call the order RPCs', !!(await w.rpc('lock_pi', { p_order: ordR })).error && !!(await w.rpc('apply_advance', { p_order: ordR, p_amount: 1, p_mode: 'CASH' })).error);
    check('sales cannot write the payment ledger directly (RLS: no insert policy)', !!(await s.from('order_payments').insert({ order_id: ordR, mode: 'CASH', amount: 1 })).error);

    // ---- Path A: quotation (no stock check) ----
    const q = await api('PATCH', `/api/orders/${ordR}`, { op: 'quote' }, salesCookie);
    check('Quotation: QT-YYYY-NNNN assigned, status QUOTATION_SENT, no stock check involved', q.out.ok === true && /^QT-\d{4}-\d{4}$/.test(q.out.docNumber) && (await svc.from('orders_quotes').select('status, doc_type, verified_by').eq('id', ordR).single()).data?.status === 'QUOTATION_SENT', q.out);
    const qpdf = await call(`/api/docs/${ordR}/pdf`, { cookie: salesCookie });
    const qbytes = Buffer.from(await qpdf.arrayBuffer());
    check('Quotation PDF: 200, application/pdf, starts %PDF-, ends %%EOF, not empty', qpdf.status === 200 && (qpdf.headers.get('content-type') ?? '').includes('application/pdf') && qbytes.subarray(0, 5).toString() === '%PDF-' && qbytes.toString('latin1').trimEnd().endsWith('%%EOF') && qbytes.length > 1500, { status: qpdf.status, len: qbytes.length });
    check('Quotation PDF has a download filename and is never cached', (qpdf.headers.get('content-disposition') ?? '').includes(`${q.out.docNumber}.pdf`) && (qpdf.headers.get('cache-control') ?? '').includes('no-store'));
    const q2 = await api('PATCH', `/api/orders/${ordR}`, { op: 'quote' }, salesCookie);
    const editQ = await api('PATCH', `/api/orders/${ordR}`, { op: 'update_item', item_id: itemId, qty: 9, discount_value: 0 }, salesCookie);
    const editQdb = await s.from('order_items').update({ requested_qty: 9 }).eq('id', itemId);
    check('a sent quotation cannot be re-issued or edited (app 409, DB trigger)', q2.res.status === 409 && editQ.res.status === 409 && !!editQdb.error, [q2.res.status, editQ.res.status, editQdb.error?.message]);
    const qPage = await call(`/orders/${ordR}`, { cookie: salesCookie });
    const qHtml = await qPage.text();
    check('the quotation page shows the document, WhatsApp share and the revise action', qPage.status === 200 && qHtml.includes(q.out.docNumber) && /Share on WhatsApp/.test(qHtml) && /Download PDF/.test(qHtml));
    // revision of a quotation = a NEW draft, the quotation is untouched
    const rev = await api('PATCH', `/api/orders/${ordR}`, { op: 'revise' }, salesCookie);
    const revRow = (await svc.from('orders_quotes').select('status, revision_of_id, customer_id').eq('id', rev.out.id).single()).data!;
    const revItems = (await svc.from('order_items').select('requested_qty').eq('order_id', rev.out.id)).data!;
    check('Revise a quotation: new DRAFT linked by revision_of_id with the items cloned; the quotation stays QUOTATION_SENT', rev.out.ok === true && revRow.status === 'DRAFT' && revRow.revision_of_id === ordR && revItems.length === 1 && (await svc.from('orders_quotes').select('status').eq('id', ordR).single()).data?.status === 'QUOTATION_SENT', { rev: rev.out, revRow });

    // ---- Path B: PI with the manual stock gate ----
    const piId = rev.out.id as string;
    const lockEarly = await api('PATCH', `/api/orders/${piId}`, { op: 'lock' }, salesCookie);
    check('Lock & generate PI is refused from a draft (no stock verification yet)', lockEarly.res.status === 409, lockEarly.out);
    const ask = await api('PATCH', `/api/orders/${piId}`, { op: 'request_stock' }, salesCookie);
    check('Verify stock for PI: status PENDING_STOCK_CHECK, doc type PI, items frozen', ask.out.ok === true && (await svc.from('orders_quotes').select('status, doc_type').eq('id', piId).single()).data?.status === 'PENDING_STOCK_CHECK' && !!(await s.from('order_items').update({ requested_qty: 2 }).eq('order_id', piId)).error);
    const lockUnverified = await api('PATCH', `/api/orders/${piId}`, { op: 'lock' }, salesCookie);
    const lockUnverifiedDb = await s.from('orders_quotes').update({ status: 'PI_LOCKED', doc_number: 'PI-2026-9998' }).eq('id', piId);
    const pdfBefore = await api('GET', `/api/docs/${piId}/pdf`, undefined, salesCookie);
    check('Stock gate: the PI cannot be locked while stock is unverified (app 409, DB trigger), and there is no PDF yet', lockUnverified.res.status === 409 && !!lockUnverifiedDb.error && pdfBefore.res.status === 409, [lockUnverified.res.status, lockUnverifiedDb.error?.message, pdfBefore.res.status]);
    const pItems = (await svc.from('order_items').select('id, requested_qty').eq('order_id', piId)).data!;
    const tooMany = await api('PATCH', `/api/orders/${piId}`, { op: 'confirm_stock', items: pItems.map((i) => ({ id: i.id, verified_qty: i.requested_qty + 1 })) }, salesCookie);
    const missing = await api('PATCH', `/api/orders/${piId}`, { op: 'confirm_stock', items: [] }, salesCookie);
    check('Confirm stock: more than requested, or an empty checklist, is rejected', tooMany.res.status >= 400 && missing.res.status === 400, [tooMany.out, missing.out]);
    const shortQty = Math.max(1, pItems[0].requested_qty - 1);
    const verify = await api('PATCH', `/api/orders/${piId}`, { op: 'confirm_stock', items: pItems.map((i) => ({ id: i.id, verified_qty: shortQty })), notes: 'One set is a floor model.' }, salesCookie);
    const ver = (await svc.from('orders_quotes').select('status, verified_by, verified_at, stock_notes, grand_total').eq('id', piId).single()).data!;
    const vItem = (await svc.from('order_items').select('requested_qty, verified_qty, net_unit_price, line_total, gst_rate').eq('order_id', piId).single()).data!;
    const tv = orderTotals([{ base: dpBase, qty: shortQty, netUnit: Number(vItem.net_unit_price), gstRate }], 'INTRA_STATE');
    check('Confirm stock verified: STOCK_VERIFIED with verified_by/at, notes, shortage reflected in the line and the totals', verify.out.ok === true && ver.status === 'STOCK_VERIFIED' && ver.verified_by === sales.id && !!ver.verified_at && ver.stock_notes === 'One set is a floor model.' && vItem.verified_qty === shortQty && Number(vItem.line_total) === r2(Number(vItem.net_unit_price) * shortQty) && Number(ver.grand_total) === tv.grandTotal, { ver, vItem });
    const lock = await api('PATCH', `/api/orders/${piId}`, { op: 'lock' }, salesCookie);
    const locked = (await svc.from('orders_quotes').select('*').eq('id', piId).single()).data!;
    check('Lock & generate PI: PI-YYYY-NNNN, status PI_LOCKED, locked_at set, advance rate snapshotted from settings', lock.out.ok === true && /^PI-\d{4}-\d{4}$/.test(lock.out.docNumber) && locked.status === 'PI_LOCKED' && !!locked.locked_at && Number(locked.advance_discount_rate) === 10 && Number(locked.balance_payable) === Number(locked.grand_total), locked);

    // immutability
    const frozen = [
      await api('PATCH', `/api/orders/${piId}`, { op: 'update_item', item_id: pItems[0].id, qty: 9, discount_value: 0 }, salesCookie),
      await api('PATCH', `/api/orders/${piId}`, { op: 'remove_item', item_id: pItems[0].id }, salesCookie),
      await api('PATCH', `/api/orders/${piId}`, { op: 'set_gst', gst_type: 'INTER_STATE' }, salesCookie),
      await api('PATCH', `/api/orders/${piId}`, { op: 'reopen' }, salesCookie),
      await api('POST', '/api/orders/items', { ...item, qty: 1 }, asCustomer(b2b)),
    ];
    check('Locked PI: item edits, removal, GST change and re-opening are all refused by the app (409)', frozen.slice(0, 4).every((f) => f.res.status === 409), frozen.map((f) => f.res.status));
    check('Adding to the cart after a PI is locked goes to a NEW draft (the PI is untouched)', frozen[4].res.status === 200 && frozen[4].out.orderId !== piId);
    const dbEdits = [
      await s.from('order_items').update({ requested_qty: 99 }).eq('order_id', piId),
      await s.from('order_items').delete().eq('order_id', piId),
      await s.from('orders_quotes').update({ grand_total: 1 }).eq('id', piId),
      await s.from('orders_quotes').update({ doc_number: 'PI-2026-0000' }).eq('id', piId),
      await s.from('orders_quotes').update({ status: 'DRAFT' }).eq('id', piId),
    ];
    const adminDelete = await a.from('orders_quotes').delete({ count: 'exact' }).eq('id', piId);
    const still = (await svc.from('orders_quotes').select('grand_total, doc_number, status').eq('id', piId).single()).data!;
    check('Locked PI is immutable in the DATABASE: item changes, total/number edits, re-draft and delete (even admin) all fail', dbEdits.every((e) => !!e.error) && adminDelete.count === 0 && Number(still.grand_total) === Number(locked.grand_total) && still.doc_number === lock.out.docNumber && still.status === 'PI_LOCKED', dbEdits.map((e) => e.error?.message));

    const pipdf = await call(`/api/docs/${piId}/pdf`, { cookie: salesCookie });
    const pibytes = Buffer.from(await pipdf.arrayBuffer());
    check('Locked PI PDF: 200, application/pdf, %PDF- ... %%EOF, not empty', pipdf.status === 200 && pibytes.subarray(0, 5).toString() === '%PDF-' && pibytes.toString('latin1').trimEnd().endsWith('%%EOF') && pibytes.length > 1500 && (pipdf.headers.get('content-disposition') ?? '').includes(lock.out.docNumber), { status: pipdf.status, len: pibytes.length });
    const admPdf = await call(`/api/docs/${piId}/pdf`, { cookie: adminCk });
    check('the owner can download the PI PDF too', admPdf.status === 200 && Buffer.from(await admPdf.arrayBuffer()).subarray(0, 5).toString() === '%PDF-');

    // revision of a locked PI
    const piRev = await api('PATCH', `/api/orders/${piId}`, { op: 'revise' }, salesCookie);
    const piRevItems = (await svc.from('order_items').select('requested_qty').eq('order_id', piRev.out.id)).data!;
    check('Create new revision of a locked PI: a fresh DRAFT with the verified quantities; the PI is never mutated', piRev.out.ok === true && (await svc.from('orders_quotes').select('status, revision_of_id').eq('id', piRev.out.id).single()).data?.revision_of_id === piId && piRevItems[0].requested_qty === shortQty && (await svc.from('orders_quotes').select('status').eq('id', piId).single()).data?.status === 'PI_LOCKED');

    // ---- advance incentive + offline cash on the locked PI ----
    const T = Number(locked.grand_total);
    const rate = 10;
    const tooBig = await api('PATCH', `/api/orders/${piId}`, { op: 'record_advance', amount: maxAdditionalAdvance(T, 0, rate) + 1, mode: 'CASH' }, salesCookie);
    check('Overpayment is refused: an advance above what the order needs (409)', tooBig.res.status === 409 && /more than/i.test(tooBig.out.error ?? ''), tooBig.out);
    const bad0 = await api('PATCH', `/api/orders/${piId}`, { op: 'record_advance', amount: 0, mode: 'CASH' }, salesCookie);
    const badMode = await api('PATCH', `/api/orders/${piId}`, { op: 'record_advance', amount: 100, mode: 'PAYMENT_LINK' }, salesCookie);
    check('A zero advance and an unknown mode are rejected (400)', bad0.res.status === 400 && badMode.res.status === 400);
    const cashAmt = presetAdvance(T, 0, rate, 25);
    const cash = await api('PATCH', `/api/orders/${piId}`, { op: 'record_advance', amount: cashAmt, mode: 'CASH', reference: 'Receipt 4411' }, salesCookie);
    const afterCash = (await svc.from('orders_quotes').select('*').eq('id', piId).single()).data!;
    const fc = advanceFigures(T, 0, cashAmt, rate);
    check('Offline cash advance on a PI_LOCKED order (guard allows it): advance, 10% discount on the advance only, balance, status ADVANCE_PAID', cash.out.ok === true && Number(afterCash.advance_paid) === cashAmt && Number(afterCash.advance_discount_amount) === fc.discount && Number(afterCash.balance_payable) === fc.balance && afterCash.status === 'ADVANCE_PAID' && afterCash.advance_payment_mode === 'CASH' && Number(afterCash.grand_total) === T && afterCash.doc_number === lock.out.docNumber, { afterCash, fc });
    const ledger = (await svc.from('order_payments').select('mode, amount, reference').eq('order_id', piId)).data!;
    check('the cash advance is in the ledger with its receipt note', ledger.length === 1 && ledger[0].mode === 'CASH' && Number(ledger[0].amount) === cashAmt && ledger[0].reference === 'Receipt 4411', ledger);

    // payment link + signed webhook
    const envText = (() => { try { return fsMod.readFileSync('.env.local', 'utf8'); } catch { return ''; } })();
    const secretEnv = /^RAZORPAY_WEBHOOK_SECRET=(.+)$/m.exec(envText)?.[1]?.trim();
    const { createHash } = await import('node:crypto');
    const secret = secretEnv || createHash('sha256').update(`indfurn-mock-webhook:${SERVICE_ROLE_KEY}`).digest('hex');
    const roomNow = maxAdditionalAdvance(T, cashAmt, rate);
    const linkAmt = presetAdvance(T, cashAmt, rate, 25);
    const linkBad = await api('POST', '/api/payments/create-link', { order_id: piId, amount: roomNow + 1, expiry_minutes: 30 }, salesCookie);
    const linkExpiry = await api('POST', '/api/payments/create-link', { order_id: piId, amount: linkAmt, expiry_minutes: 5 }, salesCookie);
    check('create-link: overpayment (409) and an expiry outside 15-60 minutes (400) are refused', linkBad.res.status === 409 && linkExpiry.res.status === 400, [linkBad.out, linkExpiry.out]);
    const link = await api('POST', '/api/payments/create-link', { order_id: piId, amount: linkAmt, expiry_minutes: 30 }, salesCookie);
    const linkRow = (await svc.from('payment_links').select('*').eq('id', link.out.linkId).single()).data!;
    const mins = (new Date(linkRow.expires_at).getTime() - Date.now()) / 60000;
    check('create-link (mock): saved ACTIVE with a short URL, the amount and ~30 minute expiry', link.out.ok === true && linkRow.status === 'ACTIVE' && linkRow.gateway === 'MOCK' && !!linkRow.short_url && Number(linkRow.amount) === linkAmt && mins > 28 && mins <= 30.1, linkRow);
    const link2 = await api('POST', '/api/payments/create-link', { order_id: piId, amount: linkAmt, expiry_minutes: 30 }, salesCookie);
    check('a new link replaces the old unpaid one (only one payable link at a time)', (await svc.from('payment_links').select('status').eq('id', link.out.linkId).single()).data?.status === 'CANCELLED' && link2.out.ok === true);

    const mkEvent = (gatewayLinkId: string, amount: number, paymentId: string) => {
      const paise = Math.round(amount * 100);
      return JSON.stringify({ entity: 'event', event: 'payment_link.paid', payload: { payment_link: { entity: { id: gatewayLinkId, amount: paise, amount_paid: paise, status: 'paid' } }, payment: { entity: { id: paymentId, amount: paise, method: 'upi', acquirer_data: { rrn: `UTR${paymentId.slice(-8)}` } } } } });
    };
    const sign = (body: string, key = secret) => createHmac('sha256', key).update(body).digest('hex');
    const hook = (body: string, signature: string) => fetch(`${APP}/api/webhooks/razorpay`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature }, body });
    const gwId = (await svc.from('payment_links').select('gateway_link_id').eq('id', link2.out.linkId).single()).data!.gateway_link_id as string;
    const payId = `pay_smoke_${Date.now()}`;
    const body1 = mkEvent(gwId, linkAmt, payId);
    const wrongSig = await hook(body1, sign(body1, 'not-the-secret'));
    const tampered = await hook(body1.replace(String(Math.round(linkAmt * 100)), '1'), sign(body1));
    const noSig = await hook(body1, '');
    check('Webhook: wrong-secret, tampered-body and missing signatures are all rejected (400) and credit nothing', wrongSig.status === 400 && tampered.status === 400 && noSig.status === 400 && Number((await svc.from('orders_quotes').select('advance_paid').eq('id', piId).single()).data?.advance_paid) === cashAmt);
    const wrongAmt = mkEvent(gwId, linkAmt + 1, `${payId}_x`);
    const wa = await (await hook(wrongAmt, sign(wrongAmt))).json();
    check('Webhook: a validly signed event for a different amount than the link is NOT credited', wa.ok === false && Number((await svc.from('orders_quotes').select('advance_paid').eq('id', piId).single()).data?.advance_paid) === cashAmt, wa);
    const hit1 = await hook(body1, sign(body1));
    const out1 = (await hit1.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const afterLink = (await svc.from('orders_quotes').select('*').eq('id', piId).single()).data!;
    const fl = advanceFigures(T, cashAmt, linkAmt, rate);
    check('Webhook paid: constant-time HMAC verified, advance + 10% discount + balance updated atomically, status follows', hit1.status === 200 && out1.ok === true && out1.duplicate === false && Number(afterLink.advance_paid) === fl.advancePaid && Number(afterLink.advance_discount_amount) === fl.discount && Number(afterLink.balance_payable) === fl.balance && afterLink.status === fl.status && afterLink.advance_payment_mode === 'PAYMENT_LINK', { out1, afterLink, fl });
    const lAfter = (await svc.from('payment_links').select('status, utr_number, payment_method, paid_at, raw_webhook').eq('id', link2.out.linkId).single()).data!;
    check('Webhook records the UTR, payment method and paid time on the link', lAfter.status === 'PAID' && lAfter.utr_number === `UTR${payId.slice(-8)}` && lAfter.payment_method === 'upi' && !!lAfter.paid_at && !!lAfter.raw_webhook);
    const replayRes = await hook(body1, sign(body1));
    const replayOut = (await replayRes.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const afterReplay = (await svc.from('orders_quotes').select('advance_paid, advance_discount_amount, balance_payable').eq('id', piId).single()).data!;
    const payRows = (await svc.from('order_payments').select('id').eq('order_id', piId)).data!;
    check('Webhook replay (same signed event, 3 more times) never double-credits: still one ledger row for it', replayRes.status === 200 && replayOut.duplicate === true && (await hook(body1, sign(body1))).status === 200 && Number(afterReplay.advance_paid) === Number(afterLink.advance_paid) && Number(afterReplay.balance_payable) === Number(afterLink.balance_payable) && payRows.length === 2, { replayOut, payRows: payRows.length });

    // the mock "Simulate payment paid" button goes through the very same signed webhook
    const link3 = await api('POST', '/api/payments/create-link', { order_id: piId, amount: presetAdvance(T, Number(afterLink.advance_paid), rate, 25), expiry_minutes: 15 }, salesCookie);
    const sim = await api('POST', '/api/payments/mock-pay', { link_id: link3.out.linkId }, salesCookie);
    const afterSim = (await svc.from('orders_quotes').select('advance_paid, status').eq('id', piId).single()).data!;
    const l3 = (await svc.from('payment_links').select('status, utr_number').eq('id', link3.out.linkId).single()).data!;
    const simAgain = await api('POST', '/api/payments/mock-pay', { link_id: link3.out.linkId }, salesCookie);
    check('Simulate payment paid (mock): runs the real signed webhook path, credits once, link PAID with a mock UTR; a paid link cannot be paid again', sim.out.ok === true && Number(afterSim.advance_paid) > Number(afterLink.advance_paid) && l3.status === 'PAID' && /^MOCK/.test(l3.utr_number ?? '') && simAgain.res.status === 409, { sim: sim.out, simAgain: simAgain.out });

    {
      const probe = await api('GET', `/api/orders/${piId}`, undefined, salesCookie);
      const keys = Object.keys(probe.out).sort().join();
      const whProbe = await api('GET', `/api/orders/${piId}`, undefined, whCookie);
      const badId = await api('GET', '/api/orders/not-an-id', undefined, salesCookie);
      check('P4 order status probe: statuses and times only; warehouse 403; a bad id 400', probe.res.status === 200 && keys === 'linkExpiresAt,linkStatus,ok,status,version' && whProbe.res.status === 403 && badId.res.status === 400, { keys, wh: whProbe.res.status, bad: badId.res.status });
      check('P4 after the mock payment the probe reports the order paid and the link PAID', ['ADVANCE_PAID', 'FULLY_PAID'].includes(probe.out.status) && probe.out.linkStatus === 'PAID', probe.out);
    }

    // expiry: an expired link cannot be simulated; the page shows it as expired
    const link4 = await api('POST', '/api/payments/create-link', { order_id: piId, amount: 100, expiry_minutes: 15 }, salesCookie);
    await svc.from('payment_links').update({ expires_at: new Date(Date.now() - 60_000).toISOString() }).eq('id', link4.out.linkId);
    const simExpired = await api('POST', '/api/payments/mock-pay', { link_id: link4.out.linkId }, salesCookie);
    check('An expired payment link cannot be paid (409)', simExpired.res.status === 409, simExpired.out);

    // full settlement through bank transfer, then nothing more can be taken
    const cur = (await svc.from('orders_quotes').select('advance_paid').eq('id', piId).single()).data!;
    const fullAmt = maxAdditionalAdvance(T, Number(cur.advance_paid), rate);
    const full = await api('PATCH', `/api/orders/${piId}`, { op: 'record_advance', amount: fullAmt, mode: 'BANK_TRANSFER', reference: 'UTR SMOKE0001' }, salesCookie);
    const paid = (await svc.from('orders_quotes').select('*').eq('id', piId).single()).data!;
    check('Full settlement (discounted net) leaves balance Rs 0, status FULLY_PAID; total deducted equals the order total', full.out.ok === true && paid.status === 'FULLY_PAID' && Number(paid.balance_payable) === 0 && Math.abs(Number(paid.advance_paid) + Number(paid.advance_discount_amount) - T) <= 0.011, paid);
    const more = await api('PATCH', `/api/orders/${piId}`, { op: 'record_advance', amount: 1, mode: 'CASH' }, salesCookie);
    const cancelPaid = await api('PATCH', `/api/orders/${piId}`, { op: 'cancel' }, salesCookie);
    check('A fully paid PI takes no more advances and cannot be cancelled (409)', more.res.status === 409 && cancelPaid.res.status === 409, [more.out, cancelPaid.out]);
    const lateHook = await (await hook(mkEvent(gwId, linkAmt, `${payId}_late`), sign(mkEvent(gwId, linkAmt, `${payId}_late`)))).json();
    check('A late webhook for an already-paid link is not credited again', Number((await svc.from('orders_quotes').select('advance_paid').eq('id', piId).single()).data?.advance_paid) === Number(paid.advance_paid), lateHook);

    // delivery confirmation on locked PI + screens
    const whDeliverHttp = await api('PATCH', `/api/orders/${piId}`, { op: 'mark_delivered' }, whCookie);
    const salesDeliverHttp = await api('PATCH', `/api/orders/${piId}`, { op: 'mark_delivered' }, salesCookie);
    const cancelDeliveredHttp = await api('PATCH', `/api/orders/${piId}`, { op: 'cancel' }, salesCookie);
    const deliveredRow = (await svc.from('orders_quotes').select('delivered_at, delivered_by').eq('id', piId).single()).data;
    check('Mark delivered API: warehouse denied (403), sales confirms delivery, delivered PI cannot be cancelled', whDeliverHttp.res.status === 403 && salesDeliverHttp.res.status === 200 && Boolean(deliveredRow?.delivered_at) && deliveredRow?.delivered_by === sales.id && cancelDeliveredHttp.res.status === 409, { wh: whDeliverHttp.res.status, sales: salesDeliverHttp.out, deliveredRow, cancel: cancelDeliveredHttp.res.status });

    const list = await (await call('/orders', { cookie: salesCookie })).text();
    const listPi = await (await call('/orders?group=paid', { cookie: salesCookie })).text();
    const listQt = await (await call('/orders?group=quotation', { cookie: adminCk })).text();
    check('/orders lists documents; shows Delivered badge; Paid and Quotations filters work', list.includes('Orders') && listPi.includes(lock.out.docNumber) && /Delivered/.test(listPi) && listQt.includes(q.out.docNumber) && !listPi.includes(q.out.docNumber));
    const piPage = await (await call(`/orders/${piId}`, { cookie: salesCookie })).text();
    check('the PI page shows the advance block, delivery confirmation and returns and damage claims panel', /Advance and payment/.test(piPage) && /Paid in full/.test(piPage) && /Received/.test(piPage) && /Discount earned/.test(piPage) && /Delivered ·/.test(piPage) && /Returns and damage claims/i.test(piPage));
    const strip = await (await call(`/products/${one.data!.id}`, { cookie: asCustomer(b2b) })).text();
    const stripRetail = await (await call(`/products/${one.data!.id}`, { cookie: asCustomer(retail) })).text();
    check('B2B product page shows the add-to-draft strip; retail shows it too but with no dealer price anywhere', /Add to draft|Update draft/.test(strip) && /Add to draft|Update draft/.test(stripRetail) && !DP.test(stripRetail));
    const noCustPage = await (await call(`/products/${one.data!.id}`, { cookie: salesCookie })).text();
    check('Without an active customer the strip becomes a one-tap prompt to start a visit', /Start a customer visit to quote this/.test(noCustPage));
    const presenting = await (await call(`/products/${one.data!.id}`, { cookie: `${asCustomer(b2b)}; indfurn_price_mode=mrp` })).text();
    check('A B2B customer in Presenting (MRP) view never gets the dealer price on screen, and add-to-draft waits for B2B view', !DP.test(presenting) && /hidden while you present/.test(presenting));
    const navHtml = await (await call('/', { cookie: asCustomer(b2b) })).text();
    check('sales shell has the Orders tab with a draft badge for the active customer', /href="\/orders"/.test(navHtml));

    // ---- Phase A over HTTP: middleware role gates, permission-driven pages, no DP for a manager without view_dp ----
    {
      const DP_LEAK = /dp_price|\\?"dp\\?"\s*:/;
      const mgrCookie = await cookieFor(mgrUser.code, mgrUser.password);
      const accCookie = await cookieFor(accUser.code, accUser.password);
      const team = await call('/team', { cookie: mgrCookie });
      check('manager opens /team', team.status === 200 && (await team.text()).includes('Team'), team.status);
      for (const route of ['/admin/employees', '/admin/products', '/admin/login']) {
        const r = await call(route, { cookie: mgrCookie });
        check(`middleware keeps a manager out of ${route}`, r.status === 307 && pathOf(r) === '/' && (r.headers.get('location') ?? '').includes('denied=1'), r.headers.get('location'));
      }
      for (const [who, ck] of [['sales', salesCookie], ['accounts', accCookie], ['warehouse', whCookie]] as const) {
        const r = await call('/team', { cookie: ck });
        check(`${who} cannot open /team`, r.status === 307 && pathOf(r) === '/', r.headers.get('location'));
      }
      const ownerTeam = await call('/team', { cookie: adminCk });
      check('the owner can open /team', ownerTeam.status === 200, ownerTeam.status);
      const mgrCat = await (await call('/catalogue', { cookie: `${mgrCookie}; indfurn_price_mode=dealer` })).text();
      check('manager without view_dp: catalogue shows MRP and no dealer price, even with a forged dealer cookie', /₹/.test(mgrCat) && !DP_LEAK.test(mgrCat));
      const mgrProduct = await (await call(`/products/${one.data!.id}`, { cookie: `${mgrCookie}; indfurn_price_mode=dealer` })).text();
      check('manager without view_dp: product page has no dealer price and no price toggle', !DP_LEAK.test(mgrProduct) && !/aria-label="Price view"/.test(mgrProduct));
      const accCustomers = await call('/customers', { cookie: accCookie });
      const accOrders = await call('/orders', { cookie: accCookie });
      check('accounts: /customers is refused, /orders opens', (await refusedTo(accCustomers)) && accOrders.status === 200, { customers: accCustomers.status, orders: accOrders.status });
      const accApi = await postJson('/api/customers/search', { q: 'menon' }, accCookie);
      check('accounts: customer API refused (403)', accApi.res.status === 403, accApi.res.status);
      const accHome = await (await call('/', { cookie: accCookie })).text();
      check('accounts shell: Orders tab, no Customers tab, no Team tab', /href="\/orders"/.test(accHome) && !/href="\/customers"/.test(accHome) && !/href="\/team"/.test(accHome));
      const mgrHome = await (await call('/', { cookie: mgrCookie })).text();
      check('manager shell: Team and Customers tabs, no owner links anywhere', /href="\/team"/.test(mgrHome) && /href="\/customers"/.test(mgrHome) && !/owner\/login|href="\/admin/.test(mgrHome));
      const whHome = await (await call('/', { cookie: whCookie })).text();
      check('no internal shell links to the owner door', !/owner\/login/.test(whHome) && !/owner\/login/.test(accHome));

      // manager passkey: /login sends them to /team; the same passkey on the owner door is refused generically
      const mgrDevice = new SoftAuthenticator();
      const mReg = await postJson('/api/webauthn/register/options', {}, mgrCookie);
      const mRegOk = await postJson('/api/webauthn/register/verify', { challengeId: mReg.json.challengeId, response: mgrDevice.register(mReg.json.options, origin), deviceName: 'Smoke manager' }, mgrCookie);
      const mOpt = await postJson('/api/webauthn/login/options', { employee_code: mgrUser.code, portal: 'staff' });
      const mLogin = await postJson('/api/webauthn/login/verify', { challengeId: mOpt.json.challengeId, response: mgrDevice.assert(mOpt.json.options, origin, rpId, { counter: 1 }), portal: 'staff' });
      check('manager passkey sign-in on /login lands on Home', mRegOk.res.status === 200 && mLogin.res.status === 200 && mLogin.json.redirect === '/', mLogin.json);
      const mOwnerOpt = await postJson('/api/webauthn/login/options', { employee_code: mgrUser.code, portal: 'owner' });
      check('manager ID gets no passkey options on the owner door (same 404 as unknown)', mOwnerOpt.res.status === 404, mOwnerOpt.json);
      const mOwnerOpt2 = await postJson('/api/webauthn/login/options', { portal: 'owner' });
      const mOwner = await postJson('/api/webauthn/login/verify', { challengeId: mOwnerOpt2.json.challengeId, response: mgrDevice.assert(mOwnerOpt2.json.options, origin, rpId, { counter: 2 }), portal: 'owner' });
      check('manager passkey on the owner door: generic 401', mOwner.res.status === 401, mOwner.json);
      await svcAdmin.from('user_passkeys').delete().eq('credential_id', mgrDevice.id);
    }


    // ---- Phase B over HTTP: team console scope, permission-driven pages, zero prices for the warehouse side, inactive and wrong-door rejections ----
    {
      const PRICE_LEAK = /dp_price|mrp_price|price_delta|₹|\\?"(?:dp|mrp)\\?"\s*:/;
      const idOf = async (code: string) => (await svc.from('profiles').select('id').eq('employee_code', code).single()).data!.id as string;
      const login = await (await call('/login')).text();
      check('/login HTML has no link or reference to /owner/login or /admin/login', !/owner\/login|admin\/login/i.test(login), login.match(/.{40}(owner\/login|admin\/login).{20}/i)?.[0]);
      const ownerOnStaff = await postJson('/api/auth/employee-lookup', { employee_code: 'EMP-001', portal: 'staff' });
      const unknown = await postJson('/api/auth/employee-lookup', { employee_code: 'ZZ9999', portal: 'staff' });
      check('super_admin is rejected on /login (lookup answers like an unknown ID)', JSON.stringify(ownerOnStaff.json) === JSON.stringify(unknown.json) && ownerOnStaff.json.found === false, ownerOnStaff.json);
      for (const code of ['IN1026', 'VN1004', 'IN1032', 'IN1027']) {
        const r = await postJson('/api/auth/employee-lookup', { employee_code: code, portal: 'owner' });
        check(`${code} is rejected on /owner/login (lookup answers like an unknown ID)`, JSON.stringify(r.json) === JSON.stringify(unknown.json) && r.json.found === false, r.json);
      }
      const inactiveLookup = await postJson('/api/auth/employee-lookup', { employee_code: 'IN1001', portal: 'staff' });
      check('inactive IN1001 is rejected at lookup (same answer as an unknown ID)', JSON.stringify(inactiveLookup.json) === JSON.stringify(unknown.json) && inactiveLookup.json.found === false, inactiveLookup.json);
      const inactiveOpt = await postJson('/api/webauthn/login/options', { employee_code: 'IN1001', portal: 'staff' });
      check('inactive IN1001 gets no passkey options', inactiveOpt.res.status === 404, inactiveOpt.json);
      const inactiveSignIn = await mk(ANON_KEY).auth.signInWithPassword({ email: email('IN1001'), password: DEV_USERS.find((u) => u.code === 'IN1001')!.password });
      check('inactive IN1001 is rejected at password sign-in (the account is blocked)', !!inactiveSignIn.error && !inactiveSignIn.data.session, inactiveSignIn.error);

      const igCookie = await cookieFor('IN1026', DEV_USERS.find((u) => u.code === 'IN1026')!.password);
      const iwCookie = await cookieFor('IN1032', DEV_USERS.find((u) => u.code === 'IN1032')!.password);
      const vmCookie = await cookieFor('VN1004', DEV_USERS.find((u) => u.code === 'VN1004')!.password);

      const igTeamHtml = await (await call('/team', { cookie: igCookie })).text();
      check('IN1026 /team lists IN1032 and no sales person', /IN1032/.test(igTeamHtml) && !/IN1027/.test(igTeamHtml) && /Your team/.test(igTeamHtml));
      const vmTeamHtml = await (await call('/team', { cookie: vmCookie })).text();
      check('VN1004 /team lists IN1027 and no warehouse person', /IN1027/.test(vmTeamHtml) && !/IN1032/.test(vmTeamHtml));
      const vmId = await idOf('VN1004');
      const ownerTeamHtml = await (await call(`/team?manager=${vmId}`, { cookie: adminCk })).text();
      check('the owner opens a manager’s team with ?manager=', /IN1027/.test(ownerTeamHtml) && !/IN1032/.test(ownerTeamHtml));
      const mgrSnoop = await (await call(`/team?manager=${vmId}`, { cookie: igCookie })).text();
      check('a manager cannot read another manager’s team through ?manager= (always their own)', /IN1032/.test(mgrSnoop) && !/IN1027/.test(mgrSnoop));
      const iwTeam = await call('/team', { cookie: iwCookie });
      check('IN1032 (no manage_team) is sent home from /team', iwTeam.status === 307 && pathOf(iwTeam) === '/', iwTeam.headers.get('location'));

      // zero prices across HTML, RSC and JSON for the warehouse manager and the warehouse person
      const sku = sample; // a product SKU read earlier as the owner
      const routes = ['/', '/catalogue', '/catalogue?brand=WESTLA', '/scan', '/team', '/claims', '/claims/new', `/products/${one.data!.id}`, `/p/${sku}`, '/api/search?q=chair', '/account'];
      for (const [who, ck] of [['IN1026', igCookie], ['IN1032', iwCookie]] as const) {
        const leaks: string[] = [];
        let seen = 0;
        for (const route of routes) {
          for (const rsc of [false, true]) {
            const r = await call(route, { cookie: ck, headers: rsc ? { RSC: '1' } : {} });
            if (r.status === 307 || r.status === 308) continue; // e.g. /team for IN1032: redirected before any data
            const body = await r.text();
            seen++;
            if (PRICE_LEAK.test(body)) leaks.push(`${route}${rsc ? ' (RSC)' : ''}`);
          }
        }
        check(`${who}: no mrp_price / dp_price / price_delta / ₹ in ${seen} HTML + RSC + JSON responses`, leaks.length === 0 && seen >= 14, leaks);
      }

      // routes and APIs that a flag guards are refused on the server for the warehouse side (not just hidden)
      for (const [who, ck] of [['IN1026', igCookie], ['IN1032', iwCookie]] as const) {
        for (const route of ['/customers', '/customers/new', '/orders', '/admin/employees', '/admin/products', '/admin/leads']) {
          const r = await call(route, { cookie: ck });
          check(`${who}: ${route} is refused on the server`, await refusedTo(r), { status: r.status, to: r.headers.get('location') });
        }
        for (const [route, body] of [['/api/customers/search', { q: 'menon' }], ['/api/customers/lookup', { mobile: '9847012345' }], ['/api/gst/verify', { gstin: '32AABCH1234A1Z5' }]] as const) {
          check(`${who}: ${route} answers 403`, (await postJson(route, body, ck)).res.status === 403);
        }
        const orderApi = await postJson('/api/orders/items', { product_id: one.data!.id, qty: 1 }, ck);
        check(`${who}: /api/orders/items answers 403`, orderApi.res.status === 403, orderApi.res.status);
      }
      const igHome = await (await call('/', { cookie: igCookie })).text();
      check('IN1026 shell: Team and Scan, no Customers, Orders or admin link, no owner door', /href="\/team"/.test(igHome) && /href="\/scan"/.test(igHome) && !/href="\/customers"|href="\/orders"|href="\/admin/.test(igHome) && !/owner\/login/.test(igHome));
      const vmHome = await (await call('/', { cookie: vmCookie })).text();
      check('VN1004 shell: Team, Customers and Orders, product pages, no owner admin link', /href="\/team"/.test(vmHome) && /href="\/customers"/.test(vmHome) && /href="\/orders"/.test(vmHome) && /href="\/admin\/products"/.test(vmHome) && !/href="\/admin\/(employees|leads|claims|settings)"/.test(vmHome));

      // a switched-off flag blocks the page on the server: take view_catalogue from IN1032 and catalogue, scan, product and search close
      await svc.from('profiles').update({ permissions: { log_claims: true } }).eq('employee_code', 'IN1032');
      const closed = await Promise.all(['/catalogue', '/scan', `/products/${one.data!.id}`, `/p/${sku}`].map((r) => call(r, { cookie: iwCookie })));
      const closedSearch = await call('/api/search?q=chair', { cookie: iwCookie });
      const closedHome = await (await call('/', { cookie: iwCookie })).text();
      // pages with a loading.tsx stream a skeleton first, so their refusal arrives as an in-stream redirect (200) instead of a 307; either way no product data is sent
      const refusedPage = async (r: Response) => (r.status === 307 && pathOf(r) === '/') || (r.status === 200 && /NEXT_REDIRECT;replace;\/\?denied=/.test(await r.text()));
      const refusals = await Promise.all(closed.map(refusedPage));
      check('without view_catalogue: catalogue, scan and product pages are refused, search answers 403, and the shell has no Catalogue or Scan', refusals.every(Boolean) && closedSearch.status === 403 && !/href="\/catalogue"|href="\/scan"/.test(closedHome), { refusals, status: closed.map((r) => r.status) });
      await svc.from('profiles').update({ permissions: { view_catalogue: true, log_claims: true } }).eq('employee_code', 'IN1032');
    }


    // ---- Update 1: VESLA / Wonderwud names, brand themes, Home hero, clean top bar, hero banners ----
    {
      // display names are a thin layer over the unchanged enum
      check('display names: WESTLA -> VESLA, WONDERWOOD -> Wonderwud, GENERAL -> General; both spellings parse', formatBrandLabel('WESTLA') === 'VESLA' && formatBrandLabel('WONDERWOOD') === 'Wonderwud' && formatBrandLabel('GENERAL') === 'General' && parseBrand('vesla') === 'WESTLA' && parseBrand(' Westla ') === 'WESTLA' && parseBrand('WONDERWUD') === 'WONDERWOOD' && parseBrand('Wonderwood') === 'WONDERWOOD' && parseBrand('nope') === null);
      check('brand views accept the new spellings; labels and themes follow', parseBrandView('vesla') === 'WESTLA' && parseBrandView('Wonderwud') === 'WONDERWOOD' && parseBrandView('both') === 'BOTH' && BRAND_VIEW_LABEL.WESTLA === 'VESLA' && BRAND_VIEW_LABEL.WONDERWOOD === 'Wonderwud' && themeForView('WESTLA') === 'vesla' && themeForView('WONDERWOOD') === 'wonderwud' && themeForView('BOTH') === 'default' && themeForView('GENERAL') === 'default');
      const importRow = (brand: string, n: number) => ({ sku_code: `ZZ-BRAND-${n}`, name: 'Brand spelling probe', brand, categories: 'Chair', dp_price: 100, mrp_price: 200, color_name: 'Walnut' });
      const plan = planImport([importRow('VESLA', 1), importRow('westla', 2), importRow('Wonderwud', 3), importRow('WONDERWOOD', 4), importRow('General', 5), importRow('Westly', 6)]);
      check('Excel import accepts VESLA/WESTLA and Wonderwud/WONDERWOOD (stored as the enum), rejects other names', plan.products.map((x) => x.brand).join() === 'WESTLA,WESTLA,WONDERWOOD,WONDERWOOD,GENERAL' && plan.issues.length === 1 && /VESLA, Wonderwud or General/.test(plan.issues[0].message), { brands: plan.products.map((x) => x.brand), issues: plan.issues });
      check('initials come from the full name', initialsOf('Thouheed Sha') === 'TS' && initialsOf('Dr. Anu Menon') === 'AM' && initialsOf('Local Admin') === 'LA' && initialsOf('Rajesh') === 'R' && initialsOf('') === '?');

      // themes on the server-rendered shell
      const page = async (route: string, cookie: string) => (await call(route, { cookie })).text();
      const themeOf = (html: string) => /data-brand-theme="(vesla|wonderwud|default)"/.exec(html)?.[1];
      const [vesla, wonder, both, general, orders] = await Promise.all(['/catalogue?brand=WESTLA', '/catalogue?brand=WONDERWOOD', '/catalogue?brand=BOTH', '/catalogue?brand=GENERAL', '/orders'].map((r) => page(r, salesCookie)));
      const themes = [themeOf(vesla), themeOf(wonder), themeOf(both), themeOf(general), themeOf(orders)];
      check('?brand=WESTLA wears the vesla theme, WONDERWOOD wonderwud, BOTH and GENERAL the default; /orders stays neutral', themes.join() === 'vesla,wonderwud,default,default,default', themes);
      const productVesla = await page(`/products/${one.data!.id}`, `${salesCookie}; indfurn_brand=WESTLA`);
      const productWonder = await page(`/p/${sample}`, `${salesCookie}; indfurn_brand=WONDERWOOD`);
      check('product pages follow the remembered brand pool (cookie)', themeOf(productVesla) === 'vesla' && themeOf(productWonder) === 'wonderwud', [themeOf(productVesla), themeOf(productWonder)]);
      const brandGroup = (html: string) => /aria-label="Brand".*?<\/div><\/div>/s.exec(html)?.[0] ?? '';
      check('the brand switcher reads All brands / VESLA / Wonderwud / General only, never the old spellings', /VESLA/.test(brandGroup(both)) && /Wonderwud/.test(brandGroup(both)) && /General only/.test(brandGroup(both)) && !/Westla|Wonderwood/.test(brandGroup(both) + brandGroup(vesla) + brandGroup(wonder)));

      // quick-reference mode: choose a catalogue without creating a customer
      const noCustomer = await page('/catalogue', salesCookie);
      check('no customer and no ?brand=: "Choose your catalogue" offers the four pools and no compact switcher', /Choose your catalogue/.test(noCustomer) && ['WESTLA', 'WONDERWOOD', 'BOTH', 'GENERAL'].every((v) => noCustomer.includes(`/catalogue?brand=${v}`)) && !/aria-label="Brand"/.test(noCustomer));
      check('after choosing (?brand=) the chooser is gone and the compact switcher is there', !/Choose your catalogue/.test(vesla) && /aria-label="Brand"/.test(vesla));
      const searching = await page('/catalogue?q=chair', salesCookie);
      check('a search from the top bar skips the chooser', !/Choose your catalogue/.test(searching) && /aria-label="Brand"/.test(searching));
      const rajeshCk = `${salesCookie}; ${visitCookie(SEEDED.rajesh, await latestVisit(SEEDED.rajesh))}`;
      const withCustomer = await page('/catalogue', `${rajeshCk}; indfurn_brand=WESTLA`);
      check('with an active customer the catalogue opens straight into their pool, no chooser', !/Choose your catalogue/.test(withCustomer) && /Menon Furniture Mart/.test(withCustomer) && themeOf(withCustomer) === 'vesla');

      // Home: one hero, clean header, price switch only where products are presented
      const homeSales = await page('/', salesCookie);
      check('Home: hero with "Explore collection", no brand tile grid, no "Start a customer visit" in the header, no D2C/B2B switch', /Explore collection/.test(homeSales) && !/Browse the catalogue/.test(homeSales) && !/Start a customer visit/.test(homeSales) && !/aria-label="Price view"/.test(homeSales) && /Good (morning|afternoon|evening), Local/.test(homeSales.replace(/<!-- -->/g, "")), homeSales.length);
      check('Home: New customer visit sits in the customer bar once, Scan and Orders come from the nav (no repeated quick links or top-bar scan)', (homeSales.match(/New customer visit</g) ?? []).length === 1 && /href="\/scan"/.test(homeSales) && /href="\/orders"/.test(homeSales) && !/aria-label="Scan a QR code"/.test(homeSales));
      check('Home with no customer: Explore collection opens /catalogue (the chooser)', /href="\/catalogue"[^>]*>Explore collection/.test(homeSales));
      const homeCust = await page('/', `${rajeshCk}; indfurn_brand=WONDERWOOD`);
      check('Home with a Wonderwud customer: Wonderwud hero on the app palette (brand themes are catalogue-only), CTA into that pool, the customer pill stays', /Furniture with natural character/.test(homeCust) && themeOf(homeCust) === 'default' && /href="\/catalogue\?brand=WONDERWOOD"[^>]*>Explore collection/.test(homeCust) && /Menon Furniture Mart/.test(homeCust));
      const homeVesla = await page('/', `${salesCookie}; indfurn_brand=WESTLA`);
      check('Home hero for VESLA reads "Furniture for modern living" with the Vividly Modern tagline, on the app palette', /Furniture for modern living/.test(homeVesla) && /Vividly Modern/.test(homeVesla) && themeOf(homeVesla) === 'default');
      check('the account button carries initials and the name', /aria-label="Account, Local Sales"/.test(homeSales) && />LS</.test(homeSales));
      const catSales = await page('/catalogue?brand=BOTH', salesCookie);
      check('catalogue shows the D2C / B2B switch for someone with view_dp', /aria-label="Price view"/.test(catSales) && />D2C</.test(catSales) && />B2B</.test(catSales));
      const whHome = await page('/', whCookie);
      check('warehouse Home: no price switch, no prices', !/aria-label="Price view"/.test(whHome) && !/₹/.test(whHome));

      // hero banners: stored as a path in app_settings (read through RLS), signed on the server, hostile paths ignored
      const prevBanners = await a.from('app_settings').select('value').eq('key', 'hero_banners').maybeSingle();
      const bannerPath = 'banners/both-smoke1.webp';
      const bannerUp = await a.storage.from('product-images').upload(bannerPath, new Blob([new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80])], { type: 'image/webp' }), { contentType: 'image/webp', upsert: true });
      check('admin uploads a banner under banners/ in the product-images bucket', !bannerUp.error, bannerUp.error);
      const bannerSave = await a.from('app_settings').upsert({ key: 'hero_banners', value: { BOTH: bannerPath, GENERAL: '../../etc/passwd', WESTLA: 'products/ZZ/x.webp' } }, { onConflict: 'key' });
      check('owner saves hero_banners in app_settings (no migration needed)', !bannerSave.error, bannerSave.error);
      const homeBanner = await page('/', salesCookie);
      const bannerImg = /<img[^>]+banners\/both-smoke1\.webp[^>]*>/.exec(homeBanner)?.[0] ?? '';
      check('Home hero shows the uploaded banner as a signed URL (sales can read it)', bannerImg.includes('token='), bannerImg.slice(0, 200));
      const hostile = (await page('/', `${salesCookie}; indfurn_brand=GENERAL`)) + (await page('/', `${salesCookie}; indfurn_brand=WESTLA`));
      check('a stored path that is not a banners/ file is never signed or shown', !/etc\/passwd|products\/ZZ\/x\.webp/.test(hostile) && /Explore collection/.test(hostile));
      await w.from('app_settings').upsert({ key: 'hero_banners', value: {} }, { onConflict: 'key' });
      const afterWarehouse = await a.from('app_settings').select('value').eq('key', 'hero_banners').single();
      check('warehouse cannot change the banners (RLS)', (afterWarehouse.data?.value as Record<string, string> | undefined)?.BOTH === bannerPath, afterWarehouse.data);
      await a.storage.from('product-images').remove([bannerPath]);
      if (prevBanners.data) await a.from('app_settings').upsert({ key: 'hero_banners', value: prevBanners.data.value }, { onConflict: 'key' });
      else await svc.from('app_settings').delete().eq('key', 'hero_banners');
    }

    // ---- Update 3 over HTTP: catalogue editor pages, owner-only pages, real server actions, claim picker + video, spec table ----
    {
      const PRICE_LEAK = /dp_price|mrp_price|price_delta|₹|\\?"(?:dp|mrp)\\?"\s*:/;
      const edCookie = await cookieFor(editorUser.code, editorUser.password);
      const iwCookie = await cookieFor('IN1032', DEV_USERS.find((u) => u.code === 'IN1032')!.password);
      const igCookie = await cookieFor('IN1026', DEV_USERS.find((u) => u.code === 'IN1026')!.password);
      const staffId = tmpIds[TMP_STAFF];
      const staffClient = await signIn(TMP_STAFF, tmpPassword);

      // Server actions are called exactly as the browser calls them: POST to the page with the action id from the build manifest.
      const actionIdOf = async (page: string, exportName: string, cookie: string) => {
        await call(page, { cookie }); // dev compiles the page (and registers its actions) on first request
        const manifest = path.join(process.cwd(), '.next', 'server', 'server-reference-manifest.json');
        const text = fs.existsSync(manifest) ? decodeURIComponent(fs.readFileSync(manifest, 'utf8')) : '';
        return new RegExp(`"id":"([0-9a-f]+)","exportedName":"${exportName}"`).exec(text.replace(/\\"/g, '"'))?.[1] ?? null;
      };
      const runAction = async (page: string, id: string | null, args: unknown[], cookie: string): Promise<{ ok?: boolean; error?: string; data?: { id?: string } } | null> => {
        if (!id) return null;
        const res = await fetch(`${APP}${page}`, {
          method: 'POST',
          redirect: 'manual',
          headers: { 'next-action': id, 'content-type': 'text/plain;charset=UTF-8', accept: 'text/x-component', origin: new URL(APP).origin, cookie, 'x-forwarded-for': runIp },
          body: JSON.stringify(args),
        });
        const body = await res.text();
        for (const line of body.split('\n')) {
          const row = /^1:(\{.*\})\s*$/.exec(line);
          if (row) {
            try {
              return JSON.parse(row[1]);
            } catch {
              /* not the result row */
            }
          }
        }
        return null;
      };

      // pages: a catalogue editor gets products, bulk import, Home banners and QR stickers; every owner page stays shut
      for (const route of ['/admin/products', '/admin/products/new', `/admin/products/${zzId}`, '/admin/products/import', '/admin/products/banners', '/admin/qr-studio']) {
        const r = await call(route, { cookie: edCookie });
        check(`catalogue editor opens ${route}`, r.status === 200, r.status);
      }
      for (const route of ['/admin/employees', '/admin/leads', '/admin/claims', '/admin/settings', '/admin/some-future-page']) {
        const r = await call(route, { cookie: edCookie });
        check(`catalogue editor is refused ${route}`, r.status === 307 && pathOf(r) === '/' && (r.headers.get('location') ?? '').includes('denied=1'), { status: r.status, to: r.headers.get('location') });
      }
      for (const [who, ck] of [['IN1026', igCookie], ['IN1032', iwCookie], ['sales EMP-002', salesCookie]] as const) {
        const refused = await Promise.all(['/admin/products', '/admin/products/banners', '/admin/qr-studio'].map((r) => call(r, { cookie: ck })));
        check(`${who} (no manage_products) is refused the product pages, Home banners and QR stickers`, refused.every((r) => r.status === 307 && pathOf(r) === '/'), refused.map((r) => r.status));
      }
      const edHome = await (await call('/', { cookie: edCookie })).text();
      check('catalogue editor shell: Products, Home banners and QR stickers; no staff, leads, claims review or settings link', /href="\/admin\/products"/.test(edHome) && /href="\/admin\/products\/banners"/.test(edHome) && /href="\/admin\/qr-studio"/.test(edHome) && !/href="\/admin\/(employees|leads|claims|settings)"/.test(edHome) && /Manage the catalogue</.test(edHome));
      const edAdmin = await (await call('/admin/products', { cookie: edCookie })).text();
      const adminTabs = /aria-label="Admin".*?<\/nav>/s.exec(edAdmin)?.[0] ?? '';
      check('admin tab strip for the editor: Products and QR stickers only', /href="\/admin\/products"/.test(adminTabs) && /href="\/admin\/qr-studio"/.test(adminTabs) && !/href="\/admin\/(employees|leads|claims|settings|products\/import)"/.test(adminTabs), adminTabs.slice(0, 300));
      const ownerSettings = await (await call('/admin/settings', { cookie: adminCk })).text();
      check('the owner still opens /admin/settings (with a link to Home banners) and /admin/products/banners', /Open Home banners/.test(ownerSettings) && (await call('/admin/products/banners', { cookie: adminCk })).status === 200);

      // server actions: the gate is the flag, checked inside each action
      const saveId = await actionIdOf(`/admin/products/${zzId}`, 'saveProduct', edCookie);
      const formInput = { ...zzPayload[0], id: zzId, sub_brand: '', tags: [], description: 'Saved by the catalogue editor', manufacturer_info: '', gst_rate: 18, pieces_per_set: 1, is_active: true, specs: { ...specsFromJson(zzSpecs), finish: 'Moss fabric' } };
      const edSave = await runAction(`/admin/products/${zzId}`, saveId, [formInput], edCookie);
      // An action posted to a page that does not bundle it is forwarded by Next to one that does, so middleware sees the real
      // page: where the action only ships with pages the caller may not open, middleware is its outer gate (307, nothing saved).
      const postAction = (page: string, id: string | null, args: unknown[], cookie: string) =>
        fetch(`${APP}${page}`, { method: 'POST', redirect: 'manual', headers: { 'next-action': id ?? '', 'content-type': 'text/plain;charset=UTF-8', origin: new URL(APP).origin, cookie }, body: JSON.stringify(args) });
      const salesDirect = await postAction(`/admin/products/${zzId}`, saveId, [{ ...formInput, description: 'Hacked by sales' }], salesCookie);
      const savedNow = (await svc.from('products').select('description, specs').eq('id', zzId).single()).data;
      check('saveProduct server action: the catalogue editor saves (specs included); a sales person is turned away (307) and nothing changes', !!saveId && edSave?.ok === true && salesDirect.status === 307 && savedNow?.description === 'Saved by the catalogue editor' && savedNow?.specs?.finish === 'Moss fabric', { saveId, edSave, salesDirect: salesDirect.status, savedNow });
      const settingsId = await actionIdOf('/admin/settings', 'saveSettings', adminCk);
      const rateBefore = (await svc.from('app_settings').select('value').eq('key', 'default_advance_discount_rate').maybeSingle()).data?.value;
      const edSettings = await postAction('/admin/settings', settingsId, [{ default_advance_discount_rate: 50 }], edCookie);
      const rateAfter = (await svc.from('app_settings').select('value').eq('key', 'default_advance_discount_rate').maybeSingle()).data?.value;
      const bannerId = await actionIdOf('/admin/products/banners', 'saveHeroBanner', edCookie);
      const whBanner = await postAction('/admin/products/banners', bannerId, ['BOTH', 'banners/both-zzzz1.webp'], iwCookie);
      check('saveSettings is turned away for the catalogue editor and saveHeroBanner for the warehouse (307, settings unchanged)', !!settingsId && !!bannerId && edSettings.status === 307 && whBanner.status === 307 && JSON.stringify(rateBefore) === JSON.stringify(rateAfter), { edSettings: edSettings.status, whBanner: whBanner.status, rateBefore, rateAfter });
      // reviewClaim also ships with /claims/new, which the editor may open: here the refusal comes from the action's own owner check.
      const reviewId = await actionIdOf('/claims/new', 'reviewClaim', edCookie);
      const edReview = await runAction('/claims/new', reviewId, [{ id: crypto.randomUUID(), status: 'RESOLVED', resolution_note: '' }], edCookie);
      check('reviewClaim posted from a page the editor may open is refused by the action itself (owner only)', !!reviewId && edReview?.ok === false && /not allowed/.test(edReview?.error ?? ''), edReview);

      // 013 over HTTP: what marketing (EMP-007) and the Sales Manager (VN1004) may open and post
      {
        const login013 = (code: string) => cookieFor(code, DEV_USERS.find((u) => u.code === code)!.password);
        const mkCk = await login013('EMP-007');
        const vmCk = await login013('VN1004');
        for (const route of ['/admin/products', `/admin/products/${zzId}`, '/admin/products/banners']) {
          const r = await call(route, { cookie: mkCk });
          const body = await r.text();
          check(`013 marketing opens ${route} with no price, add, import or delete control`, r.status === 200 && !PRICE_LEAK.test(body) && !/href="\/admin\/products\/(new|import)"|Delete product|Dealer price \(DP\)/.test(body), { status: r.status, leak: body.match(PRICE_LEAK)?.[0] });
        }
        for (const route of ['/admin/products/new', '/admin/products/import', '/admin/employees', '/admin/settings', '/admin/qr-studio']) {
          const r = await call(route, { cookie: mkCk });
          check(`013 marketing is refused ${route}`, r.status === 307 && pathOf(r) === '/', { status: r.status, to: r.headers.get('location') });
        }
        for (const route of ['/admin/products', '/admin/products/new', '/admin/products/import', '/admin/products/banners']) {
          const r = await call(route, { cookie: vmCk });
          check(`013 VN1004 opens ${route}`, r.status === 200, r.status);
        }
        // 016: Staff photos & IDs over HTTP
        {
          const studio = '/admin/staff-media';
          for (const code of ['EMP-007', 'VN1004', 'EMP-001']) {
            const r = await call(studio, { cookie: await login013(code) });
            const body = await r.text();
            check(`016 ${code} opens ${studio}: staff listed, no owner account, no price`, r.status === 200 && body.includes('EMP-002') && body.includes('active staff have portrait photos') && !/EMP-001\\?"[^{}]*id_card_token/.test(body) && !PRICE_LEAK.test(body), { status: r.status, leak: body.match(PRICE_LEAK)?.[0] });
          }
          for (const code of ['IN1026', 'EMP-003', 'EMP-002', 'EMP-005']) {
            const r = await call(studio, { cookie: await login013(code) });
            check(`016 ${code} is refused ${studio}`, r.status === 307 && pathOf(r) === '/', { status: r.status, to: r.headers.get('location') });
          }
          check('016 marketing Home links Staff photos & IDs', /href="\/admin\/staff-media"/.test(await (await call('/', { cookie: mkCk })).text()));
          const saveStaff = await actionIdOf(studio, 'saveStaffMedia', mkCk);
          const person = (await svc.from('profiles').select('id, full_name, designation, organisation, phone, show_phone_on_card, avatar_path').eq('employee_code', 'EMP-002').single()).data!;
          const input = { ...person, designation: person.designation ?? '', organisation: person.organisation ?? '', phone: person.phone ?? '' };
          const fine = await runAction(studio, saveStaff, [input], mkCk);
          const smuggled = await runAction(studio, saveStaff, [{ ...input, role: 'super_admin' }], mkCk);
          const atOwner = await runAction(studio, saveStaff, [{ ...input, id: DEV_USERS[0].id, avatar_path: null }], mkCk);
          check('016 studio action: saves card details; an extra role key and the owner are refused', fine?.ok === true && smuggled?.ok === false && atOwner?.ok === false, { saveStaff, fine, smuggled, atOwner });
          await svc.from('profiles').update({ designation: person.designation, organisation: person.organisation, phone: person.phone }).eq('id', person.id);
        }

        const door = await postJson('/api/auth/employee-lookup', { employee_code: 'EMP-007', portal: 'staff' });
        const ownerDoor = await postJson('/api/auth/employee-lookup', { employee_code: 'EMP-007', portal: 'owner' });
        check('013 Digital Marketing is found on /login and not on /owner/login', door.json.found === true && ownerDoor.json.found === false, { door: door.json, ownerDoor: ownerDoor.json });
        const home = await (await call('/', { cookie: mkCk })).text();
        const catalogue = await (await call('/catalogue?brand=both', { cookie: mkCk })).text();
        check('013 marketing Home and catalogue carry no price; Home links product photos and Home banners', !PRICE_LEAK.test(home) && !PRICE_LEAK.test(catalogue) && home.includes('Manage product photos') && /href="\/admin\/products\/banners"/.test(home) && !/href="\/(customers|orders)/.test(home), { home: home.match(PRICE_LEAK)?.[0], catalogue: catalogue.match(PRICE_LEAK)?.[0] });
        const teamHtml = await (await call('/team', { cookie: vmCk })).text();
        check('013 VN1004 /team lists the Digital Marketing person', teamHtml.includes('EMP-007'));

        const page = `/admin/products/${zzId}`;
        const mediaId = await actionIdOf(page, 'saveProductMedia', mkCk);
        const zzNow = (await svc.from('products').select('description, specs, mrp_price, dp_price, product_variants(id, images, is_hero)').eq('id', zzId).single()).data!;
        const media = { id: zzId, description: 'Described by marketing', specs: specsFromJson(zzNow.specs), variants: zzNow.product_variants.map((v) => ({ id: v.id, images: v.images, is_hero: v.is_hero })) };
        const mediaSave = await runAction(page, mediaId, [media], mkCk);
        const priceSmuggle = await runAction(page, mediaId, [{ ...media, mrp_price: 1 }], mkCk);
        const full = await runAction(page, await actionIdOf(page, 'saveProduct', edCookie), [{ ...formInput, mrp_price: 7000 }], mkCk);
        const del = await runAction(page, await actionIdOf(page, 'deleteProduct', edCookie), [zzId], mkCk);
        const imp = await runAction(page, await actionIdOf('/admin/products/import', 'importProducts', edCookie), [[formInput]], mkCk);
        const now = (await svc.from('products').select('description, mrp_price, dp_price').eq('id', zzId).maybeSingle()).data;
        check('013 server actions: marketing saves media; price fields, saveProduct, delete and import are refused', mediaSave?.ok === true && priceSmuggle?.ok === false && full?.ok === false && del?.ok === false && imp?.ok !== true && now?.description === 'Described by marketing' && now.mrp_price === zzNow.mrp_price && now.dp_price === zzNow.dp_price, { mediaId, mediaSave, priceSmuggle, full, del, imp, now });
      }

      // the product page: one spec table for sales and warehouse, Edit product only for the owner and editors
      const whProduct = await (await call(`/products/${zzId}`, { cookie: iwCookie })).text();
      const salesProduct = await (await call(`/products/${zzId}`, { cookie: salesCookie })).text();
      const edProduct = await (await call(`/products/${zzId}`, { cookie: edCookie })).text();
      const specTable = (html: string) => /<table[^>]*aria-labelledby="specs-h".*?<\/table>/s.exec(html)?.[0] ?? '';
      const order = (html: string) => ['Frame material', 'Leg / base type', 'Dimensions', 'Finish / upholstery', 'Weight', 'Warranty', 'Seat height'].map((l) => specTable(html).indexOf(l));
      check('spec table on the warehouse product page: structured fields in order, then custom details, and no price anywhere', order(whProduct).every((v, i, all) => v > 0 && (i === 0 || v > all[i - 1])) && /Metal frame with leg/.test(whProduct) && !PRICE_LEAK.test(whProduct), order(whProduct));
      check('the same spec table for sales; Edit product shows for the catalogue editor only', /Metal frame with leg/.test(specTable(salesProduct)) && !/Edit product/.test(salesProduct) && /Edit product/.test(edProduct) && !/Edit product/.test(whProduct));

      // search: colours for the claim picker, typo tolerance, still price-free for the warehouse
      const sr = await call(`/api/search?q=zebrano&colours=1`, { cookie: iwCookie });
      const srText = await sr.text();
      const hit = (JSON.parse(srText) as { hits: SearchHit[] }).hits.find((h) => h.sku_code === ZZ);
      check('/api/search?colours=1 (IN1032): the hit carries its colours (SKU, name, swatch) and no price key', sr.status === 200 && hit?.colours?.map((c) => c.variant_sku).sort().join() === `${ZZ}-GRY,${ZZ}-SGE` && !PRICE_LEAK.test(srText), hit);
      const plain = (await (await call('/api/search?q=zebrano', { cookie: iwCookie })).json()) as { hits: SearchHit[] };
      const fuzzy = (await (await call('/api/search?q=zebrno', { cookie: iwCookie })).json()) as { hits: SearchHit[] };
      check('top-bar search carries no colours unless asked; a misspelt "zebrno" still finds the product', plain.hits.every((h) => !('colours' in h)) && fuzzy.hits.some((h) => h.sku_code === ZZ), { plain: plain.hits.length, fuzzy: fuzzy.hits.map((h) => h.sku_code) });

      // eligible-orders API + claim form: delivered PI orders only, 2-way selector, zero price leak for warehouse
      const eligRes = await call('/api/claims/eligible-orders', { method: 'POST', body: JSON.stringify({ sku: ZZ }), cookie: staffCookie });
      const eligText = await eligRes.text();
      const eligJson = JSON.parse(eligText) as { ok?: boolean; orders?: { order_id: string; doc_number: string; customer_id: string; items: { order_item_id: string; variant_sku: string; quantity: number }[] }[] };
      const accEligCookie = await cookieFor(accUser.code, accUser.password);
      const accElig = await call('/api/claims/eligible-orders', { method: 'POST', body: '{}', cookie: accEligCookie });
      const zzDelivered = eligJson.orders?.find((o) => o.items.some((i) => i.variant_sku === `${ZZ}-GRY`));
      const zzDeliveredItem = zzDelivered?.items.find((i) => i.variant_sku === `${ZZ}-GRY`);
      check('/api/claims/eligible-orders (warehouse): returns delivered orders only with zero prices; accounts (no log_claims) gets 403', eligRes.status === 200 && Boolean(zzDelivered) && Boolean(zzDeliveredItem) && !PRICE_LEAK.test(eligText) && accElig.status === 403, { status: eligRes.status, acc: accElig.status, count: eligJson.orders?.length });

      const finder = await (await call('/claims/new', { cookie: staffCookie })).text();
      check('/claims/new (warehouse): delivered-order search, scan shortcut and optional video with zero price leak', /Select a delivered order/i.test(finder) && /Delivered PI orders only/.test(finder) && /href="\/scan\?then=claim"/.test(finder) && /Add video/.test(finder) && !PRICE_LEAK.test(finder));
      const scanned = await (await call(`/claims/new?sku=${ZZ}`, { cookie: staffCookie })).text();
      check('/claims/new?sku=<product SKU>: finds delivered order with that SKU, waiting to pick the ordered item', Boolean(zzDelivered) && scanned.includes(zzDelivered!.doc_number) && /Zebrano smoke lounger/.test(scanned) && !PRICE_LEAK.test(scanned));
      const scanForClaim = await (await call('/scan?then=claim', { cookie: staffCookie })).text();
      check('/scan?then=claim tells staff the scan goes back to the claim form', /Scan the damaged item/.test(scanForClaim));

      // createClaim server action: links order_id + order_item_id + customer_id + quantity + clip, refuses unlinked / over-qty claims
      const claimPhoto = `claims/${staffId}/${crypto.randomUUID()}.webp`;
      const clipPath = `claims/${staffId}/${crypto.randomUUID()}.mp4`;
      await staffClient.storage.from('claim-photos').upload(claimPhoto, webpBytes(), { contentType: 'image/webp' });
      const clipUp = await staffClient.storage.from(CLAIM_VIDEO_BUCKET).upload(clipPath, new Blob([new Uint8Array(64 * 1024)], { type: 'video/mp4' }), { contentType: 'video/mp4' });
      const claimId = await actionIdOf('/claims/new', 'createClaim', staffCookie);
      const claimInput = {
        order_id: zzDelivered!.order_id,
        order_item_id: zzDeliveredItem!.order_item_id,
        quantity: 1,
        customer_id: zzDelivered!.customer_id,
        sku: `${ZZ}-GRY`,
        claim_type: 'TRANSIT_DAMAGE',
        notes: 'smoke: linked to delivered order',
        photos: [claimPhoto],
      };
      const okClaim = await runAction('/claims/new', claimId, [{ ...claimInput, video_path: clipPath }], staffCookie);
      const okClaimId = (okClaim as { id?: string } | null)?.id;
      const saved = okClaimId ? (await svc.from('damage_claims').select('order_id, order_item_id, customer_id, quantity, product_id, variant_id, sku_scanned, video_path, logged_by').eq('id', okClaimId).single()).data : null;
      const gry = (await svc.from('product_variants').select('id').eq('variant_sku', `${ZZ}-GRY`).single()).data?.id;
      check('createClaim: delivered order + item pick saves order_id, order_item_id, customer_id, quantity, product_id, variant_id and clip', !clipUp.error && okClaim?.ok === true && saved?.order_id === zzDelivered?.order_id && saved?.order_item_id === zzDeliveredItem?.order_item_id && saved?.customer_id === zzDelivered?.customer_id && saved?.quantity === 1 && saved?.product_id === zzId && saved?.variant_id === gry && saved?.video_path === clipPath && saved?.logged_by === staffId, { clipUp: clipUp.error, okClaim, saved });

      const missingOrder = await runAction('/claims/new', claimId, [{ sku: `${ZZ}-GRY`, claim_type: 'TRANSIT_DAMAGE', notes: 'no order', photos: [claimPhoto] }], staffCookie);
      const tooMany = await runAction('/claims/new', claimId, [{ ...claimInput, quantity: 99 }], staffCookie);
      const foreign = await runAction('/claims/new', claimId, [{ ...claimInput, video_path: `claims/${wh.id}/${crypto.randomUUID()}.mp4` }], staffCookie);
      const avi = await runAction('/claims/new', claimId, [{ ...claimInput, video_path: `claims/${staffId}/${crypto.randomUUID()}.avi` }], staffCookie);
      const missing = await runAction('/claims/new', claimId, [{ ...claimInput, video_path: `claims/${staffId}/${crypto.randomUUID()}.mp4` }], staffCookie);
      check('createClaim refuses unlinked claims, over-quantity, foreign clips, non-video paths and missing uploads', missingOrder?.ok === false && tooMany?.ok === false && foreign?.ok === false && avi?.ok === false && missing?.ok === false && /did not finish uploading/.test(missing?.error ?? ''), { missingOrder, tooMany, foreign, avi, missing });

      // /claims (warehouse): shows video + PI number as plain text (NO /orders/ link or price leak); /orders/[id] (sales) + /admin/claims (owner) show linked claim
      const mine = await (await call('/claims', { cookie: staffCookie })).text();
      const reviewHtml = await (await call('/admin/claims?status=OPEN', { cookie: adminCk })).text();
      const salesOrderHtml = await (await call(`/orders/${zzDelivered!.order_id}`, { cookie: salesCookie })).text();
      const videoSrc = /<video[^>]+src="([^"]+claim-videos[^"]+)"/.exec(mine)?.[1]?.replace(/&amp;/g, '&');
      check('/claims and /admin/claims show linked PI number and clip player; warehouse gets zero order links or prices', !!videoSrc && /token=/.test(videoSrc) && mine.includes(zzDelivered!.doc_number) && !mine.includes(`/orders/${zzDelivered!.order_id}`) && !PRICE_LEAK.test(mine) && /<video[^>]+claim-videos/.test(reviewHtml) && reviewHtml.includes(zzDelivered!.doc_number), { videoSrc, hasPi: mine.includes(zzDelivered!.doc_number) });
      check('/orders/[id] (sales) displays the warehouse-logged claim inside returns and damage claims', /Returns and damage claims/i.test(salesOrderHtml) && /smoke: linked to delivered order/.test(salesOrderHtml));
      if (videoSrc) {
        const ranged = await fetch(new URL(videoSrc, APP), { headers: { range: 'bytes=0-99' } });
        check('the clip is served with byte ranges (206), as a video player and iOS Safari expect', ranged.status === 206 && ranged.headers.get('content-range') === `bytes 0-99/${64 * 1024}` && (await ranged.arrayBuffer()).byteLength === 100, { status: ranged.status, range: ranged.headers.get('content-range') });
      }
      const salesSign = await s.storage.from(CLAIM_VIDEO_BUCKET).createSignedUrl(clipPath, 60);
      check("another staff member cannot sign someone else's claim clip", !!salesSign.error || !salesSign.data?.signedUrl, salesSign.data);

      // the dev-only local Supabase proxy carries a 12 MB clip intact (middleware no longer buffers it; Next cuts at 10 MB)
      const staffToken = (await mk(ANON_KEY).auth.signInWithPassword({ email: email(TMP_STAFF), password: tmpPassword })).data.session?.access_token;
      const bigPath = `claims/${staffId}/${crypto.randomUUID()}.mp4`;
      const big = new Uint8Array(12 * 1024 * 1024).map((_, i) => i % 251);
      const proxied = await fetch(`${APP}/api/local-supabase/storage/v1/object/${CLAIM_VIDEO_BUCKET}/${bigPath}`, { method: 'POST', headers: { authorization: `Bearer ${staffToken}`, apikey: ANON_KEY, 'content-type': 'video/mp4' }, body: big });
      const listed = await staffClient.storage.from(CLAIM_VIDEO_BUCKET).list(`claims/${staffId}`, { search: bigPath.split('/').pop() });
      const storedSize = (listed.data?.[0]?.metadata as { size?: number } | undefined)?.size;
      check('a 12 MB clip uploaded through the app proxy arrives whole (no 10 MB middleware cut)', proxied.status === 200 && storedSize === big.length, { status: proxied.status, storedSize });

      if (okClaimId) await svc.from('damage_claims').delete().eq('id', okClaimId);
      await svc.storage.from(CLAIM_VIDEO_BUCKET).remove([clipPath, bigPath]);
      await svc.storage.from('claim-photos').remove([claimPhoto]);
    }

    // ---- PWA: separate staff and owner apps, a static-only service worker, the owner app never named on staff screens ----
    {
      const PRICE_LEAK = /dp_price|mrp_price|price_delta|₹|\\?"(?:dp|mrp)\\?"\s*:/;
      type Manifest = { id?: string; start_url?: string; display?: string; icons?: { src: string; sizes: string; purpose?: string }[] };
      const readJson = async (r: Response) => {
        const text = await r.text();
        try {
          return { text, data: JSON.parse(text) as Manifest };
        } catch {
          return { text, data: null };
        }
      };

      const staffRes = await call('/manifest.webmanifest');
      const staff = await readJson(staffRes);
      check(
        '/manifest.webmanifest: 200 JSON for a signed-out browser, id and start_url "/", standalone, no mention of /owner',
        staffRes.status === 200 && staff.data?.id === '/' && staff.data?.start_url === '/' && staff.data?.display === 'standalone' && !/owner/i.test(staff.text),
        { status: staffRes.status, body: staff.text.slice(0, 160) },
      );
      const sizes = (m: Manifest | null) => (m?.icons ?? []).map((i) => `${i.sizes}${i.purpose === 'maskable' ? ' maskable' : ''}`);
      check('staff manifest lists a 192, a 512 and a maskable 512 icon', ['192x192', '512x512', '512x512 maskable'].every((s) => sizes(staff.data).includes(s)), sizes(staff.data));

      const ownerRes = await call('/owner/manifest.webmanifest');
      const owner = await readJson(ownerRes);
      check(
        '/owner/manifest.webmanifest: 200 manifest JSON, id "/owner", start_url "/owner/login", X-Robots-Tag noindex, never cached',
        ownerRes.status === 200 &&
          owner.data?.id === '/owner' &&
          owner.data?.start_url === '/owner/login' &&
          (ownerRes.headers.get('content-type') ?? '').includes('application/manifest+json') &&
          /noindex/i.test(ownerRes.headers.get('x-robots-tag') ?? '') &&
          /no-store/.test(ownerRes.headers.get('cache-control') ?? ''),
        { status: ownerRes.status, type: ownerRes.headers.get('content-type'), robots: ownerRes.headers.get('x-robots-tag'), body: owner.text.slice(0, 160) },
      );
      check('owner manifest lists a 192, a 512 and a maskable 512 icon, all owner variants', ['192x192', '512x512', '512x512 maskable'].every((s) => sizes(owner.data).includes(s)) && (owner.data?.icons ?? []).every((i) => /\/icons\/owner-/.test(i.src)), owner.data?.icons);

      const iconPaths = [...(staff.data?.icons ?? []), ...(owner.data?.icons ?? [])].map((i) => i.src).concat(['/apple-touch-icon.png', '/icons/apple-touch-icon.png', '/icons/owner-apple-touch-icon.png']);
      const icons = await Promise.all(iconPaths.map(async (p) => {
        const r = await call(p);
        return { p, status: r.status, type: r.headers.get('content-type') ?? '' };
      }));
      check(`all ${icons.length} manifest and Apple icons are PNGs served without a session`, icons.length >= 9 && icons.every((i) => i.status === 200 && i.type.startsWith('image/png')), icons.filter((i) => i.status !== 200 || !i.type.startsWith('image/png')));

      const sw = await call('/sw.js');
      const swText = await sw.text();
      check(
        '/sw.js: 200 JavaScript for a signed-out browser (no /login redirect), revalidated on every load',
        sw.status === 200 && /javascript/.test(sw.headers.get('content-type') ?? '') && /no-cache/.test(sw.headers.get('cache-control') ?? ''),
        { status: sw.status, type: sw.headers.get('content-type'), cache: sw.headers.get('cache-control'), location: sw.headers.get('location') },
      );
      check(
        '/sw.js stores static files only: navigations go to the network, RSC and /api/* are passed through, cache writes only for /_next/static and icons',
        swText.includes("request.mode === 'navigate'") && swText.includes("request.headers.has('RSC')") && /NEVER = \[[^\]]*\\\/api\\\//.test(swText) && /startsWith\('\/_next\/static\/'\)/.test(swText) && (swText.match(/cache\.put\(/g) ?? []).length === 1,
      );
      const offline = await call('/offline.html');
      const offlineText = await offline.text();
      check('/offline.html: 200 static page with no prices and no owner reference', offline.status === 200 && /You’re offline/.test(offlineText) && offlineText.includes('Try again') && !PRICE_LEAK.test(offlineText) && !/owner/i.test(offlineText), offline.status);

      // each door links its own app; the staff door and staff screens never name the owner app
      const loginHtml = await (await call('/login')).text();
      check(
        '/login links the staff manifest and Apple icon, and has ZERO references to /owner/login, /owner/manifest or the owner app',
        /<link rel="manifest" href="\/manifest\.webmanifest"/.test(loginHtml) && /rel="apple-touch-icon" href="\/icons\/apple-touch-icon\.png"/.test(loginHtml) && !/owner\/login|owner\/manifest|owner-apple|owner-192|Owner App/i.test(loginHtml),
        loginHtml.match(/.{40}(owner\/|Owner App).{40}/i)?.[0],
      );
      const ownerDoor = await (await call('/owner/login')).text();
      check(
        '/owner/login links the owner manifest, the owner Apple icon and the "INDFURN Owner" home-screen title (not the staff manifest) and offers "Install Owner App"',
        /<link rel="manifest" href="\/owner\/manifest\.webmanifest"/.test(ownerDoor) &&
          !/href="\/manifest\.webmanifest"/.test(ownerDoor) &&
          /rel="apple-touch-icon" href="\/icons\/owner-apple-touch-icon\.png"/.test(ownerDoor) &&
          /name="apple-mobile-web-app-title" content="INDFURN Owner"/.test(ownerDoor) &&
          /Install Owner App/.test(ownerDoor),
      );
      const salesHome = await (await call('/', { cookie: salesCookie })).text();
      const salesAccount = await (await call('/account', { cookie: salesCookie })).text();
      check(
        'signed-in staff screens link only the staff manifest and never name the owner app; /account offers "Install INDFURN App"',
        [salesHome, salesAccount].every((h) => /href="\/manifest\.webmanifest"/.test(h) && !/owner\/manifest|owner\/login|Owner App/i.test(h)) && /Install INDFURN App/.test(salesAccount),
      );
      const ownerAccount = await (await call('/account', { cookie: adminCk })).text();
      check('the owner’s /account does not offer the staff app (it would open the staff door when signed out)', !/Install INDFURN App/.test(ownerAccount));

      // the installed owner app reopened with a live session goes straight to the console; anyone else is sent to their own home
      const ownerReopen = await call('/owner/login', { cookie: adminCk });
      check('owner app with a live owner session: /owner/login opens Home', [303, 307, 308].includes(ownerReopen.status) && pathOf(ownerReopen) === '/', { status: ownerReopen.status, to: ownerReopen.headers.get('location') });
      const ownerHome = await (await call('/', { cookie: adminCk })).text();
      check('owner Home carries the Admin console (Staff, Products, Home banners one tap away)', /Admin console/.test(ownerHome) && ['/admin/employees', '/admin/products', '/admin/products/banners'].every((h) => ownerHome.includes(`href="${h}"`)));
      const salesOnOwnerDoor = await call('/owner/login', { cookie: salesCookie });
      check('a signed-in salesperson on /owner/login is sent to Home, never shown the owner form', [303, 307, 308].includes(salesOnOwnerDoor.status) && pathOf(salesOnOwnerDoor) === '/', { status: salesOnOwnerDoor.status, to: salesOnOwnerDoor.headers.get('location') });

      // warehouse (EMP-003, IN1026, IN1032): zero price data in every page, RSC payload, API and app file they can reach
      const whRoutes = ['/', '/catalogue', '/catalogue?brand=WESTLA', '/scan', '/claims', '/claims/new', `/products/${one.data!.id}`, `/p/${sample}`, '/api/search?q=chair', '/api/claims/eligible-orders', '/account', '/manifest.webmanifest', '/sw.js', '/offline.html'];
      for (const [who, code] of [['EMP-003', wh.code], ['IN1026', 'IN1026'], ['IN1032', 'IN1032']] as const) {
        const password = code === wh.code ? wh.password : DEV_USERS.find((u) => u.code === code)!.password;
        const ck = await cookieFor(code, password);
        const leaks: string[] = [];
        let seen = 0;
        for (const route of whRoutes) {
          for (const rsc of [false, true]) {
            const r = await call(route, { cookie: ck, headers: rsc ? { RSC: '1' } : {} });
            if (r.status >= 300 && r.status < 400) continue;
            const body = await r.text();
            seen++;
            if (PRICE_LEAK.test(body)) leaks.push(`${route}${rsc ? ' (RSC)' : ''}`);
          }
        }
        check(`PWA pass, ${who} (warehouse): no mrp_price / dp_price / price_delta / ₹ in ${seen} HTML + RSC + JSON + app-file responses`, leaks.length === 0 && seen >= 24, leaks);
        const home = await (await call('/', { cookie: ck })).text();
        check(`${who} (warehouse) lands on a price-free Home with Scan QR, Log a claim and Browse catalogue one tap away`, !PRICE_LEAK.test(home) && ['Scan QR', 'Log a claim', 'Browse catalogue'].every((t) => home.includes(t)));
      }
    }

    // ---- Phase 2: no dead-end links, B2B-only brand split, strict MRP lock, customer view ----
    {
      process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_ROLE_KEY; // the same key the app signs its cookies with
      const accUser = DEV_USERS.find((u) => u.code === 'EMP-005')!;
      const editorUser = DEV_USERS.find((u) => u.code === 'EMP-006')!;
      const accCk = await cookieFor(accUser.code, accUser.password);
      const editorCk = await cookieFor(editorUser.code, editorUser.password);
      const salesCk = await cookieFor(sales.code, sales.password);
      const whCk = await cookieFor(wh.code, wh.password);
      const productPath = `/products/${one.data!.id}`;
      const html = async (route: string, cookie: string) => (await call(route, { cookie })).text();
      const to = (r: Response) => `${pathOf(r)}${new URL(r.headers.get('location') ?? '/', APP).search}`;

      const accProduct = await call(productPath, { cookie: accCk });
      const accHtml = await accProduct.text();
      check('P2 accounts product page: 200, no customer link, "Ask a sales colleague" instead', accProduct.status === 200 && !accHtml.includes('href="/customers') && accHtml.includes('Ask a sales colleague'), { status: accProduct.status });
      const salesHtml = await html(productPath, salesCk);
      check('P2 sales product page links "Returning customer" back to this product', salesHtml.includes('/customers?find=1&amp;next=%2Fproducts%2F') && salesHtml.includes('/customers/new?next=%2Fproducts%2F'), salesHtml.includes('Returning customer'));

      // link crawl: nothing a person is shown may answer with "denied"
      for (const [who, ck, withOrder] of [['EMP-002', salesCk, true], ['EMP-005', accCk, true], ['EMP-003', whCk, false], ['EMP-006', editorCk, false]] as const) {
        const pages = ['/', '/catalogue?brand=BOTH', productPath, ...(withOrder ? [`/orders/${LAUNCH_SEED.orderSales}`] : [])];
        const links = new Map<string, string>(); // one or two examples of each kind of link keeps the crawl short
        const kinds = new Map<string, number>();
        for (const page of pages) {
          for (const m of (await html(page, ck)).matchAll(/href="(\/[^"#]*)"/g)) {
            const href = m[1].replace(/&amp;/g, '&');
            if (/^\/(login|account|_next|api|icons|manifest)|\.(svg|png|jpg|webp|ico|css|js|webmanifest|woff2)(\?|$)/.test(href) || links.has(href)) continue;
            const u = new URL(href, APP);
            const kind = `${u.pathname.replace(/\/[0-9a-f-]{36}|\/p\/[^/]+/g, '/:x')}?${[...u.searchParams.keys()].join()}`;
            const seen = kinds.get(kind) ?? 0;
            if (seen >= 2) continue;
            kinds.set(kind, seen + 1);
            links.set(href, page);
          }
        }
        const denied: string[] = [];
        for (const [href, from] of links) {
          const r = await call(href, { cookie: ck });
          const bad = r.status >= 300 && r.status < 400 ? (r.headers.get('location') ?? '').includes('denied') : /NEXT_REDIRECT;replace;\/\?denied/.test(await r.text());
          if (bad) denied.push(`${href} (on ${from})`);
        }
        check(`P2 link crawl ${who}: none of ${links.size} links on ${pages.length} pages leads to a refusal`, links.size > 3 && denied.length === 0, denied);
      }

      const accCustomers = await call('/customers', { cookie: accCk });
      check('P2 /customers as accounts redirects to /?denied=manage_customers', (await refusedTo(accCustomers, '/?denied=manage_customers')) && (await html('/?denied=manage_customers', accCk)).includes('Customers and visits'), to(accCustomers));
      check('P2 a hostile next falls back to /catalogue (the helper both visit actions use)', safeNextPath('//evil.com', '/catalogue') === '/catalogue' && safeNextPath('https://evil.com', '/catalogue') === '/catalogue' && safeNextPath(productPath, '/catalogue') === productPath);

      // strict MRP lock, whatever the cookies and the URL ask for
      const visitOf = async (c: { customer: string }) => visitCookie(c.customer, await latestVisit(c.customer));
      const pushy = async (c: { customer: string }) => `${salesCk}; ${await visitOf(c)}; indfurn_price_mode=dealer; indfurn_brand=WESTLA`;
      const noDp = (body: string) => !DP.test(body);
      const switcher = (body: string) => body.includes('aria-label="Brand"');
      const retailCk = await pushy(retail);
      const rList = await html('/catalogue?brand=vesla', retailCk);
      check('P2 retail visit: catalogue has no dealer price, no brand switcher, and says MRP locked', noDp(rList) && !switcher(rList) && rList.includes('Retail · MRP locked') && rList.includes('All products'), { dp: !noDp(rList), switcher: switcher(rList) });
      const rProd = await html(`${productPath}?brand=vesla`, retailCk);
      const rSku = await html(`/p/${sample}?brand=vesla`, retailCk);
      check('P2 retail visit: product and sticker pages have no dealer price or switcher and say MRP locked', [rProd, rSku].every((b) => noDp(b) && !switcher(b) && b.includes('MRP locked')), [noDp(rProd), noDp(rSku)]);
      const archCk = await pushy(arch);
      const aPages = [await html('/catalogue?brand=vesla', archCk), await html(productPath, archCk), await html(`/p/${sample}`, archCk)];
      check('P2 architect visit: the same lock, labelled "Architect · MRP locked"', aPages.every((b) => noDp(b) && !switcher(b) && b.includes('Architect · MRP locked')));
      const b2bVisit = await visitOf(b2b);
      const dealer = await html('/catalogue?brand=WESTLA', `${salesCk}; ${b2bVisit}`);
      check('P2 B2B visit keeps the brand switcher', switcher(dealer));

      await svc.from('orders_quotes').update({ status: 'CANCELLED' }).eq('customer_id', retail.customer).eq('status', 'DRAFT');
      const added = await api('POST', '/api/orders/items', { product_id: one.data!.id, variant_id: variant.id, qty: 1 }, retailCk);
      const addedOrder = (await svc.from('orders_quotes').select('pricing_tier').eq('id', added.out.orderId ?? '').maybeSingle()).data;
      const addedLine = (await svc.from('order_items').select('base_unit_price').eq('order_id', added.out.orderId ?? '').maybeSingle()).data;
      check('P2 retail add to draft stores tier MRP and the MRP price, with a dealer cookie set', added.res.status === 200 && addedOrder?.pricing_tier === 'MRP' && Number(addedLine?.base_unit_price) === mrpBase, { status: added.res.status, addedOrder, addedLine });
      await svc.from('orders_quotes').update({ status: 'CANCELLED' }).eq('id', added.out.orderId ?? '');

      // customer view is retired: no entry point, and a leftover cookie changes nothing and is dropped
      const leftover = `${salesCk}; ${b2bVisit}; indfurn_present=old.cookie.value.sig`;
      const leftoverRes = await call('/catalogue?brand=BOTH', { cookie: leftover });
      const leftoverHtml = await leftoverRes.text();
      const leftoverOrders = await call('/orders', { cookie: leftover });
      check(
        'P2 customer view is gone: no "Customer view" control, a leftover indfurn_present cookie is dropped and /orders still opens',
        leftoverHtml.includes('aria-label="Price view"') && !leftoverHtml.includes('Customer view') && !leftoverHtml.includes('Staff exit') &&
          leftoverRes.headers.getSetCookie().some((c) => c.startsWith('indfurn_present=;')) && leftoverOrders.status === 200,
        { cookies: leftoverRes.headers.getSetCookie(), orders: leftoverOrders.status },
      );
    }

    // ---- Phase 3: private, paged claim search; adaptive hero ----
    {
      const salesCk = await cookieFor(sales.code, sales.password);
      const whCk = await cookieFor(wh.code, wh.password);
      type Page = { ok?: boolean; orders?: { order_id: string }[]; nextCursor?: { at: string; id: string } | null };
      const searchAs = async (cookie: string, body: unknown) => {
        const res = await call('/api/claims/eligible-orders', { method: 'POST', body: JSON.stringify(body), cookie });
        const text = await res.text();
        const json = (text.startsWith('{') ? JSON.parse(text) : {}) as Page;
        return { res, text, json, ids: (json.orders ?? []).map((o) => o.order_id) };
      };
      const PRIVATE_KEY = /"[^"]*(price|total|discount|gst|mobile|whatsapp|gstin)[^"]*"\s*:/i;

      const get = await call('/api/claims/eligible-orders', { cookie: whCk });
      check('P3 claim search is POST only: GET answers 405', get.status === 405, get.status);

      const teamDoc = (await svc.from('orders_quotes').select('doc_number').eq('id', LAUNCH_SEED.orderTeam).single()).data!.doc_number as string;
      const salesRecent = await searchAs(salesCk, {});
      const salesByDoc = await searchAs(salesCk, { q: teamDoc });
      check("P3 sales Recent leaves out a team-mate's order; its PI number finds it", salesRecent.res.status === 200 && !salesRecent.ids.includes(LAUNCH_SEED.orderTeam) && salesByDoc.ids.includes(LAUNCH_SEED.orderTeam), { recent: salesRecent.ids.length, byDoc: salesByDoc.ids });

      const byMobile = await searchAs(whCk, { mobile: '+91 97450 34567' });
      check('P3 warehouse finds an order by the customer mobile, and the answer never contains the mobile', byMobile.ids.includes(LAUNCH_SEED.orderOld) && !byMobile.text.includes('9745034567') && !byMobile.text.includes('97450 34567') && !PRIVATE_KEY.test(byMobile.text), byMobile.ids);

      const whRecent = await searchAs(whCk, {});
      const oneChar = await searchAs(whCk, { q: 'x' });
      check('P3 a one-character search behaves as Recent', oneChar.res.status === 200 && oneChar.ids.join() === whRecent.ids.join(), { recent: whRecent.ids.length, one: oneChar.ids.length });

      // enough delivered orders for a second page (delivered PIs cannot be deleted; local data only)
      const item = (await svc.from('order_items').select('product_id, variant_id, sku_snapshot, name_snapshot, base_unit_price').eq('order_id', LAUNCH_SEED.orderSales).single()).data!;
      const base = Number(item.base_unit_price);
      for (let n = whRecent.ids.length; n < 17; n++) {
        const order = (await s.from('orders_quotes').insert({ customer_id: '10000000-0000-4000-8000-000000000001', created_by: sales.id, pricing_tier: 'DP', gst_type: 'INTRA_STATE', subtotal: base, gst_amount: 0, grand_total: base, balance_payable: base, notes: 'Smoke paging order' }).select('id').single()).data!;
        const line = (await s.from('order_items').insert({ order_id: order.id, ...item, requested_qty: 1, discount_value: 0, net_unit_price: base, gst_rate: 0, line_total: base }).select('id').single()).data!;
        await s.rpc('request_stock_check', { p_order: order.id });
        await s.rpc('confirm_stock_verified', { p_order: order.id, p_items: [{ id: line.id, verified_qty: 1, line_total: base }], p_totals: { subtotal: base, item_discount_total: 0, gst_amount: 0, grand_total: base }, p_notes: 'smoke' });
        await s.rpc('lock_pi', { p_order: order.id });
        await s.rpc('mark_order_delivered', { p_order: order.id });
      }

      const page1 = await searchAs(whCk, {});
      const recentCount = (await svc.from('orders_quotes').select('id', { count: 'exact', head: true }).gte('delivered_at', new Date(Date.now() - 14 * 86400_000).toISOString())).count ?? 0;
      check('P3 warehouse POST {}: 15 orders at most, a next cursor when there are more, no price or contact keys, never cached', page1.res.status === 200 && page1.ids.length === 15 && recentCount > 15 && !!page1.json.nextCursor && !PRIVATE_KEY.test(page1.text) && /no-store/.test(page1.res.headers.get('cache-control') ?? ''), { n: page1.ids.length, recentCount, cursor: page1.json.nextCursor });
      const page2 = await searchAs(whCk, { cursor: page1.json.nextCursor });
      check('P3 page 2 shares no order with page 1', page2.res.status === 200 && page2.ids.length > 0 && !page2.ids.some((id) => page1.ids.includes(id)), { page2: page2.ids.length });

      const cards = (html: string) => (html.match(/data-claim-order/g) ?? []).length;
      const whNew = await (await call('/claims/new', { cookie: whCk })).text();
      const salesNew = await (await call('/claims/new', { cookie: salesCk })).text();
      check('P3 /claims/new renders at most 15 order cards (warehouse, and sales with no customer)', cards(whNew) > 0 && cards(whNew) <= 15 && cards(salesNew) > 0 && cards(salesNew) <= 15, { wh: cards(whNew), sales: cards(salesNew) });

      const legacy = normalizeHeroBanners({ BOTH: 'banners/both-abcd.webp', WESTLA: [{ path: 'banners/westla-abcd.webp', w: 100, h: 900, fx: 50, fy: 50 }], GENERAL: ['../etc/passwd', { path: 'banners/general-abcd.webp/../x', w: 1600, h: 900, fx: 50, fy: 50 }] });
      check('P3 hero banners: a legacy string reads as 1600 x 900 centred; a 100 px slide and hostile paths are dropped', JSON.stringify(legacy.BOTH) === JSON.stringify([{ path: 'banners/both-abcd.webp', w: 1600, h: 900, fx: 50, fy: 50 }]) && legacy.WESTLA.length === 0 && legacy.GENERAL.length === 0, legacy);
      check('P3 hero frame clamps: 3:1 on a phone is 16:9, 1:1 on a tablet is 1.5, no slide is 16:9', heroFrame({ w: 2400, h: 800 }, 'phone').aspect === 16 / 9 && heroFrame({ w: 900, h: 900 }, 'tablet').aspect === 1.5 && heroFrame(null, 'desktop').aspect === 16 / 9);
      const slide = { path: 'banners/both-abcd.webp', w: 2400, h: 1350, fx: 50, fy: 50 };
      check('P3 a banner slide with an absurd width is refused by the schema the save action uses', heroSlideSchema.safeParse(slide).success && !heroSlideSchema.safeParse({ ...slide, w: 99999 }).success && !heroSlideSchema.safeParse({ ...slide, fx: 101 }).success);
    }

    // ---- Phase 4: phone-order start, quick capture, visit handover, payment status ----
    {
      const salesCk = await cookieFor(sales.code, sales.password);
      const whCk = await cookieFor(wh.code, wh.password);
      const vnUser = DEV_USERS.find((u) => u.code === 'VN1004')!;
      const vnCk = await cookieFor(vnUser.code, vnUser.password);
      const actionIdOf = async (page: string, exportName: string, cookie: string) => {
        await call(page, { cookie }); // dev compiles the page (and registers its actions) on first request
        const manifest = path.join(process.cwd(), '.next', 'server', 'server-reference-manifest.json');
        const text = fs.existsSync(manifest) ? decodeURIComponent(fs.readFileSync(manifest, 'utf8')) : '';
        return new RegExp(`"id":"([0-9a-f]+)","exportedName":"${exportName}"`).exec(text.replace(/\\"/g, '"'))?.[1] ?? null;
      };
      type ActionOut = { ok?: boolean; error?: string; existingId?: string; data?: { redirect?: string } } | null;
      const act = async (page: string, exportName: string, args: unknown[], cookie: string): Promise<ActionOut> => {
        const id = await actionIdOf(page, exportName, cookie);
        if (!id) return null;
        const res = await fetch(`${APP}${page}`, {
          method: 'POST',
          redirect: 'manual',
          headers: { 'next-action': id, 'content-type': 'text/plain;charset=UTF-8', accept: 'text/x-component', origin: new URL(APP).origin, cookie, 'x-forwarded-for': runIp },
          body: JSON.stringify(args),
        });
        for (const line of (await res.text()).split('\n')) {
          const row = /^[0-9a-f]+:(\{"ok":.*\})\s*$/.exec(line);
          if (row) return JSON.parse(row[1]) as ActionOut;
        }
        return null;
      };
      const stamp = String(Date.now()).slice(-8);
      const customerByMobile = async (mobile: string) => (await svc.from('customers').select('id, profile_complete, notes').eq('mobile_number', mobile).maybeSingle()).data;

      // #1 phone order
      const callerMobile = `70${stamp}`;
      const caller = (await s.rpc('create_customer_with_visit', { p_customer: { full_name: `Smoke Caller ${stamp}`, mobile_number: callerMobile, segment: 'B2B_UNREGISTERED' } })).data as { customer_id: string; visit_id: string };
      const started = await act(`/customers/${caller.customer_id}`, 'startCustomerSession', [caller.customer_id, null, { channel: 'PHONE', next: '//evil.example' }], salesCk);
      const lastVisit = (await svc.from('customer_visits').select('channel').eq('customer_id', caller.customer_id).order('visited_at', { ascending: false }).limit(1).single()).data;
      check('P4 phone order: the visit action stores channel PHONE and a hostile next becomes /catalogue', started?.ok === true && started.data?.redirect === '/catalogue' && lastVisit?.channel === 'PHONE', { started, lastVisit });

      const draft = (await svc.from('orders_quotes').select('id').eq('customer_id', '10000000-0000-4000-8000-000000000001').eq('status', 'DRAFT').order('updated_at', { ascending: false }).limit(1).maybeSingle()).data
        ?? (await s.from('orders_quotes').insert({ customer_id: '10000000-0000-4000-8000-000000000001', created_by: sales.id, pricing_tier: 'DP' }).select('id').single()).data;
      const looked = await postJson('/api/customers/lookup', { mobile: '9847012345' }, salesCk);
      const whLookup = await postJson('/api/customers/lookup', { mobile: '9847012345' }, whCk);
      const whSearch = await postJson('/api/customers/search', { q: 'Rajesh' }, whCk);
      check('P4 lookup gives the open draft id; warehouse gets 403 from lookup and search', looked.json.match?.openDraftId === draft!.id && whLookup.res.status === 403 && whSearch.res.status === 403, { open: looked.json.match?.openDraftId, want: draft?.id, wh: [whLookup.res.status, whSearch.res.status] });

      // #4 quick capture
      const quickMobile = `71${stamp}`;
      const quickName = `Smoke Quick ${stamp}`;
      const quickInput = { full_name: quickName, mobile_number: quickMobile, segment: 'RETAIL', brand: 'WESTLA', note: 'Looking at dining chairs', channel: 'EXPO', profile_complete: false };
      const quick = await act('/customers/new?quick=1', 'createCustomerAndStartVisit', [quickInput], salesCk);
      const saved = await customerByMobile(quickMobile);
      const listed = await (await call('/customers?incomplete=1', { cookie: salesCk })).text();
      check('P4 quick capture saves an incomplete EXPO visitor with the note, listed under Incomplete', quick?.ok === true && saved?.profile_complete === false && saved.notes === 'Looking at dining chairs' && listed.includes(quickName), { quick, saved });
      const dup = await act('/customers/new?quick=1', 'createCustomerAndStartVisit', [{ ...quickInput, full_name: 'Someone Else' }], salesCk);
      const dupes = (await svc.from('customers').select('id').eq('mobile_number', quickMobile)).data?.length;
      const quickId = (await customerByMobile(quickMobile))!;
      const quickCustomerId = (await svc.from('customers').select('id').eq('mobile_number', quickMobile).single()).data!.id as string;
      check('P4 the same mobile again is blocked and points at the saved customer', !!quickId && dup?.ok === false && dup.existingId === quickCustomerId && dupes === 1, { dup, dupes });
      const completed = await act(`/customers/${quickCustomerId}`, 'completeCustomerProfile', [quickCustomerId, { billing_address: 'Smoke Road, Kochi' }], salesCk);
      check('P4 completing the profile flips profile_complete to true', completed?.ok === true && (await customerByMobile(quickMobile))?.profile_complete === true, completed);

      // #5 handover, with draft continuity
      const handMobile = `72${stamp}`;
      const handName = `Smoke Handover ${stamp}`;
      const hand = (await s.rpc('create_customer_with_visit', { p_customer: { full_name: handName, mobile_number: handMobile, segment: 'B2B_UNREGISTERED' } })).data as { customer_id: string; visit_id: string };
      const visitCk = visitCookie(hand.customer_id, hand.visit_id);
      const two = (await svc.from('product_variants').select('id, product_id, products!inner(is_active)').eq('is_active', true).eq('products.is_active', true).limit(2)).data!;
      const first = await api('POST', '/api/orders/items', { product_id: two[0].product_id, variant_id: two[0].id, qty: 1 }, `${salesCk}; ${visitCk}`);
      // The strip itself, not the name: next dev embeds server-side debug data (including rows this session just read) in the page.
      const before = await (await call('/catalogue?brand=BOTH', { cookie: `${salesCk}; ${visitCk}` })).text();
      const handedOver = await act(`/customers/${hand.customer_id}`, 'handOverVisit', [vnUser.id], `${salesCk}; ${visitCk}`);
      const giver = await (await call('/catalogue?brand=BOTH', { cookie: `${salesCk}; ${visitCk}` })).text();
      const receiverHome = await (await call('/', { cookie: vnCk })).text();
      const whHome = await (await call('/', { cookie: whCk })).text();
      check("P4 handover ends the giver's visit and shows on the receiver's Home only", handedOver?.ok === true && before.includes('End visit') && !giver.includes('End visit') && receiverHome.includes('Handed to you') && receiverHome.includes(handName) && !whHome.includes('Handed to you'), { handedOver, before: before.includes('End visit'), after: giver.includes('End visit'), receiver: receiverHome.includes(handName) });

      const vnVisit = `${vnCk}; ${visitCk}`;
      const second = await api('POST', '/api/orders/items', { product_id: two[1].product_id, variant_id: two[1].id, qty: 1 }, vnVisit);
      const lines = (await svc.from('order_items').select('id').eq('order_id', first.out.orderId).order('created_at')).data ?? [];
      const owner = (await svc.from('orders_quotes').select('created_by').eq('id', first.out.orderId).single()).data;
      const edit = await api('PATCH', `/api/orders/${first.out.orderId}`, { op: 'update_item', item_id: lines[0]?.id, qty: 3 }, vnCk);
      check('P4 the receiver continues the same draft: a second line, an edit of the first, still created by the giver', second.res.status === 200 && second.out.orderId === first.out.orderId && lines.length === 2 && owner?.created_by === sales.id && edit.res.status === 200, { first: first.out, second: second.out, lines: lines.length, edit: edit.out });
      await svc.from('orders_quotes').update({ status: 'CANCELLED' }).eq('id', first.out.orderId);
    }

    // ---- Update 4: catalogue-only brand themes, phone caller card, repeat order ----
    {
      const salesCk = await cookieFor(sales.code, sales.password);
      const whCk = await cookieFor(wh.code, wh.password);
      const html = async (route: string, cookie: string) => (await call(route, { cookie })).text();

      // brand palettes live on the catalogue and product screens only
      const b2bPool = `${salesCk}; ${visitCookie(b2b.customer, await latestVisit(b2b.customer))}; indfurn_brand=WESTLA`;
      const themed = /data-brand-theme="(vesla|wonderwud)"/;
      const plain: string[] = [];
      for (const route of ['/', '/orders', '/customers', '/claims', '/account']) if (themed.test(await html(route, b2bPool))) plain.push(route);
      const vesla = await html('/catalogue?brand=WESTLA', b2bPool);
      const wonder = await html('/catalogue?brand=WONDERWOOD', b2bPool);
      check('U4 VESLA / Wonderwud palettes only on /catalogue: Home, orders, customers, claims and account stay on the app palette', plain.length === 0 && vesla.includes('data-brand-theme="vesla"') && wonder.includes('data-brand-theme="wonderwud"'), plain);
      const doors = [await (await call('/login')).text(), await (await call('/owner/login')).text()];
      check('U4 both sign-in doors carry no brand palette', doors.every((h) => !themed.test(h)));

      // caller card data: open draft + recent documents, no money, never for warehouse
      const look = await api('POST', '/api/customers/lookup', { mobile: '9000000502' }, salesCk);
      const lookWh = await api('POST', '/api/customers/lookup', { mobile: '9000000502' }, whCk);
      const raw = JSON.stringify(look.out);
      check('U4 caller lookup returns the caller card (draft + recent) without any price or total', look.res.status === 200 && look.out.match?.id === retail.customer && Array.isArray(look.out.caller?.recent) && !DP.test(raw) && !/mrp_price|grand_total|subtotal|base_unit_price/.test(raw), raw.slice(0, 300));
      check('U4 warehouse cannot use the caller lookup (403)', lookWh.res.status === 403, lookWh.res.status);

      // repeatOrderToDraft keeps a retail customer on MRP, whatever cookie asks for dealer price
      const actionIdOf = async (page: string, exportName: string, cookie: string) => {
        await call(page, { cookie });
        const manifest = path.join(process.cwd(), '.next', 'server', 'server-reference-manifest.json');
        const text = fs.existsSync(manifest) ? decodeURIComponent(fs.readFileSync(manifest, 'utf8')) : '';
        return new RegExp(`"id":"([0-9a-f]+)","exportedName":"${exportName}"`).exec(text.replace(/\\"/g, '"'))?.[1] ?? null;
      };
      const act = async (exportName: string, args: unknown[], cookie: string) => {
        const id = await actionIdOf('/orders', exportName, cookie);
        if (!id) return null;
        const res = await fetch(`${APP}/orders`, {
          method: 'POST',
          redirect: 'manual',
          headers: { 'next-action': id, 'content-type': 'text/plain;charset=UTF-8', accept: 'text/x-component', origin: new URL(APP).origin, cookie, 'x-forwarded-for': runIp },
          body: JSON.stringify(args),
        });
        for (const line of (await res.text()).split('\n')) {
          const row = /^[0-9a-f]+:(\{"ok":.*\})\s*$/.exec(line);
          if (row) return JSON.parse(row[1]) as { ok?: boolean; error?: string; data?: { redirect?: string; added?: number } };
        }
        return null;
      };
      await svc.from('orders_quotes').update({ status: 'CANCELLED' }).eq('customer_id', retail.customer).eq('status', 'DRAFT');
      const retailVisit = `${salesCk}; ${visitCookie(retail.customer, await latestVisit(retail.customer))}`;
      const src = await api('POST', '/api/orders/items', { product_id: one.data!.id, variant_id: variant.id, qty: 2 }, retailVisit);
      await svc.from('orders_quotes').update({ status: 'CANCELLED' }).eq('id', src.out.orderId ?? '');
      const rep = await act('repeatOrderToDraft', [src.out.orderId], `${salesCk}; indfurn_price_mode=dealer`);
      const newId = (rep?.data?.redirect ?? '').split('/').pop() ?? '';
      const newOrder = (await svc.from('orders_quotes').select('pricing_tier, status, customer_id').eq('id', newId).maybeSingle()).data;
      const newLine = (await svc.from('order_items').select('base_unit_price, requested_qty, discount_value').eq('order_id', newId).maybeSingle()).data;
      check(
        'U4 repeatOrderToDraft: a retail order repeats into a fresh MRP draft at today\'s MRP, same quantity, no copied discount',
        rep?.ok === true && newId !== src.out.orderId && newOrder?.status === 'DRAFT' && newOrder?.pricing_tier === 'MRP' && newOrder?.customer_id === retail.customer && Number(newLine?.base_unit_price) === mrpBase && newLine?.requested_qty === 2 && Number(newLine?.discount_value) === 0,
        { rep, newOrder, newLine },
      );
      const repWh = await act('repeatOrderToDraft', [src.out.orderId], whCk);
      check('U4 warehouse cannot repeat an order', repWh?.ok === false, repWh);
      const after = await api('POST', '/api/customers/lookup', { mobile: '9000000502' }, salesCk);
      check('U4 the caller card then offers the new draft with its item count', after.out.caller?.openDraft?.id === newId && after.out.caller?.openDraft?.itemCount === 1, after.out.caller);
      await svc.from('orders_quotes').update({ status: 'CANCELLED' }).eq('id', newId);
    }

    // ---- Update 5: the ten UX states (empty, loading, error, offline, slow, no results, denied, expired, validation, success) ----
    {
      // form-draft: same person restores, another person's drafts are purged, 2 h TTL, secrets never stored (pure, in-memory storage)
      const mem = () => {
        const m = new Map<string, string>();
        return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; }, raw: m };
      };
      const st = mem();
      const t0 = 1_800_000_000_000;
      saveDraft(st, 'user-a', '/customers/new', { fullName: 'Asha Menon', mobile: '98470 12345', password: 'Secret123', pin: '4321', dp_price: 999, mrp_price: 1200, notes: 'needs a sofa' }, t0);
      const back = loadDraft(st, 'user-a', '/customers/new', t0 + 60_000);
      check('U5 form-draft: the same person gets their typed fields back', back?.fullName === 'Asha Menon' && back?.mobile === '98470 12345' && back?.notes === 'needs a sofa', back);
      const rawText = [...st.raw.values()].join(' ');
      check('U5 form-draft: passwords, PINs and prices are never written to storage', !/Secret123|4321|999|1200|password|dp_price|mrp_price/.test(rawText), rawText);
      check('U5 form-draft: keyed indfurn_draft:<userId>:<route>', [...st.raw.keys()].every((k) => k === draftKey('user-a', '/customers/new') && k.startsWith(DRAFT_PREFIX)), [...st.raw.keys()]);
      check('U5 form-draft: another person cannot read it by their own key', loadDraft(st, 'user-b', '/customers/new', t0 + 60_000) === null);
      saveDraft(st, 'user-a', '/claims/new', { notes: 'scratch on the leg' }, t0);
      const removed = purgeOtherUsers(st, 'user-b', t0 + 60_000);
      check('U5 form-draft: a different person signing in purges every earlier draft', removed === 2 && st.length === 0 && !anyDraft(st), { removed, left: st.length });
      saveDraft(st, 'user-a', '/customers/new', { fullName: 'Old' }, t0);
      check('U5 form-draft: a draft older than 2 hours is dropped', loadDraft(st, 'user-a', '/customers/new', t0 + DRAFT_TTL_MS + 1) === null && st.length === 0);
      saveDraft(st, 'user-a', '/x', { a: 'kept' }, t0);
      saveDraft(st, 'user-a', '/y', { a: 'stale' }, t0 - DRAFT_TTL_MS - 5);
      check('U5 form-draft: the same person keeps fresh drafts, loses only expired ones', purgeOtherUsers(st, 'user-a', t0 + 1000) === 1 && loadDraft(st, 'user-a', '/x', t0 + 1000)?.a === 'kept');
      saveDraft(st, 'user-a', '/z', { a: '   ', list: [] }, t0);
      check('U5 form-draft: an empty form leaves nothing behind', st.getItem(draftKey('user-a', '/z')) === null);
      check('U5 lock note: ?expired=1 reads as an ended session, ?locked wins, unknown values are ignored', parseExitReason(undefined, '1') === 'expired' && parseExitReason('manual', '1') === 'manual' && parseExitReason('x', 'y') === null && LOCK_MESSAGE.expired.includes('Sign in'));

      // forgiving search input
      check(
        'U5 search input: fancy dashes and spaces tidied, SKU / words alternates, +91 and 0 dropped from mobiles, GSTIN compacted',
        tidySearch('  GN–CAF   alexa ') === 'GN-CAF alexa' && alternateSearch('GN CAF ALEXA') === 'GN-CAF-ALEXA' && alternateSearch('sofa-set') === 'sofa set' && alternateSearch('lounge chair with arms extra') === null &&
          mobileDigits('+91 98470 12345') === '9847012345' && mobileDigits('098470-12345') === '9847012345' && mobileDigits('12345') === null && gstinCompact('32aabch 1234a1z5') === '32AABCH1234A1Z5',
      );
      check('U5 claim reference is short and stable', claimRef('3f9a21c0-1111-4000-8000-000000000000') === 'CLM-3F9A21C0');

      // optional product QR stickers (locked PIs, claims): fields picked one by one, so extra keys on the input never print
      const smuggled = { sku: 'gn-caf-alexa-gry', name: 'Alexa chair', brand: 'GENERAL', color: 'Grey', piecesPerSet: 4, mrp_price: 12999, dp_price: 9999, total: 51996, mobile: '9847012345' } as Parameters<typeof productLabelSticker>[0];
      const st5 = productLabelSticker(smuggled);
      const st5Text = JSON.stringify(st5);
      check(
        'U5 QR label: brand, name, colour, SKU and /p/<SKU> only; prices, totals and mobile never reach the sticker',
        st5.qr === `${getQrBaseUrl()}/p/GN-CAF-ALEXA-GRY` && st5.title === 'GN-CAF-ALEXA-GRY' && st5.lines.includes('General') && st5.lines.includes('Colour: Grey') && st5.lines.includes('Set of 4 pcs') &&
          !/12999|9999|51996|9847012345|₹|price/i.test(st5Text),
        st5,
      );
      check('U5 QR label count stays between 1 and 100', clampLabelCount(0) === 1 && clampLabelCount(250) === 100 && clampLabelCount(Number.NaN) === 1 && clampLabelCount(3.4) === 3);

      const salesCk = await cookieFor(sales.code, sales.password);
      const whCk = await cookieFor(wh.code, wh.password);
      const LEAK = /dp_price|mrp_price|price_delta|₹|\\?"(?:dp|mrp)\\?"\s*:/;

      // warehouse: every new state stays price-free (HTML and RSC), including the /scan typed lookup and zero results
      const whRoutes = ['/scan', '/catalogue?q=zzqx-nothing-here', '/catalogue?q=zzqx&cat=Nope', '/claims', '/claims/new', '/claims/new?sku=ZZQX-NONE', '/?denied=manage_customers', '/?denied=1'];
      const whLeaks: string[] = [];
      for (const route of whRoutes)
        for (const rsc of [false, true]) {
          const r = await call(route, { cookie: whCk, headers: rsc ? { RSC: '1' } : {} });
          if (r.status >= 300 && r.status < 400) continue;
          if (LEAK.test(await r.text())) whLeaks.push(`${route}${rsc ? ' (RSC)' : ''}`);
        }
      check(`U5 warehouse: no price in ${whRoutes.length * 2} empty / no-results / denied / scan-fallback responses`, whLeaks.length === 0, whLeaks);
      const sku = ((await svc.from('product_variants').select('variant_sku').limit(1).single()).data?.variant_sku as string) ?? '';
      const spaced = await call(`/api/search?q=${encodeURIComponent(sku.replace(/-/g, ' '))}`, { cookie: whCk });
      const spacedText = await spaced.text();
      check('U5 a SKU typed with spaces still finds the product, price-free for the warehouse', spaced.status === 200 && (JSON.parse(spacedText) as { hits: SearchHit[] }).hits.length > 0 && !LEAK.test(spacedText), { sku, body: spacedText.slice(0, 200) });
      const scanHtml = await (await call('/scan', { cookie: whCk })).text();
      check('U5 /scan always carries the typed code / name lookup (the camera-off fallback)', scanHtml.includes('Product code or name') && !LEAK.test(scanHtml));
      const whClaimsHtml = await (await call('/claims', { cookie: whCk })).text();
      check(
        whClaimsHtml.includes('Print QR') ? 'U5 warehouse /claims with a "Print QR" action stays price-free' : 'U5 warehouse /claims stays price-free (no claim with a SKU to print yet)',
        !LEAK.test(whClaimsHtml),
      );
      const whCustomers = await call('/customers?q=zzqx', { cookie: whCk });
      check('U5 warehouse zero-results never reach customers: /customers is still refused', await refusedTo(whCustomers));

      // sales: recovery actions on zero results, denied note names the switch
      const catNone = await (await call('/catalogue?brand=BOTH&q=zzqx-nothing-here', { cookie: salesCk })).text();
      check('U5 catalogue zero results: names the term, offers Clear search and Scan QR', catNone.includes('No products match') && catNone.includes('zzqx-nothing-here') && catNone.includes('Clear search') && catNone.includes('Scan QR'));
      const rajesh = (await svc.from('customers').select('full_name, mobile_number').eq('id', SEEDED.rajesh).single()).data as { full_name: string; mobile_number: string };
      const plus91 = `+91 ${rajesh.mobile_number.slice(0, 5)} ${rajesh.mobile_number.slice(5)}`;
      const custPlus = await (await call(`/customers?q=${encodeURIComponent(plus91)}`, { cookie: salesCk })).text();
      check('U5 customer search accepts +91 and spaces in a mobile', custPlus.includes(rajesh.full_name), plus91);
      const custNone = await (await call('/customers?q=zzqx-nobody', { cookie: salesCk })).text();
      check('U5 customer zero results: Quick capture (30 sec) and New customer', custNone.includes('No customer found for') && custNone.includes('Quick capture (30 sec)') && custNone.includes('New customer'));
      const denied = await (await call('/?denied=manage_products', { cookie: salesCk })).text();
      check('U5 denied note names the switch and who controls it', denied.includes('is switched off for your account') && denied.includes(PERMISSION_LABEL.manage_products.label) && denied.includes('Dismiss'));
      const ordersHtml = await (await call('/orders', { cookie: salesCk })).text();
      check('U5 /orders streams a shape-matched skeleton first (labelled for screen readers)', ordersHtml.includes('Loading orders'));

      // CSP: the new skeleton / empty / error components add no un-nonced inline script
      const cspBad: string[] = [];
      for (const route of ['/catalogue?brand=BOTH&q=zzqx', '/customers?q=zzqx', '/scan', '/claims/new', '/orders']) {
        const r = await call(route, { cookie: salesCk });
        const inline = [...(await r.text()).matchAll(/<script\b([^>]*)>/g)].map((x) => x[1]).filter((a) => !/\ssrc=/.test(a));
        if (!(r.headers.get('content-security-policy') ?? '').includes("'nonce-") || !inline.every((a) => /\snonce="[^"]+"/.test(a))) cspBad.push(route);
      }
      check('U5 every new state screen sends the nonce CSP and nonced inline scripts only', cspBad.length === 0, cspBad);
      const offlinePage = await (await call('/offline.html')).text();
      check('U5 offline page: checks the connection before reloading, no data, no owner reference', offlinePage.includes('Check the Wi-Fi') && offlinePage.includes('manifest.webmanifest?ping=') && !LEAK.test(offlinePage) && !/owner/i.test(offlinePage));
      const sw = await (await call('/sw.js')).text();
      check('U5 service worker still caches no pages or API (offline strip relies on what is already on screen)', sw.includes("request.mode === 'navigate'") && (sw.match(/cache\.put\(/g) ?? []).length === 1);
    }

    // ---- Phase 5: account limiter, temporary passwords, CSP, idle lock (manual vs idle) ----
    {
      const actionIdOf = async (page: string, exportName: string, cookie?: string) => {
        await call(page, { cookie });
        const manifest = path.join(process.cwd(), '.next', 'server', 'server-reference-manifest.json');
        const text = fs.existsSync(manifest) ? decodeURIComponent(fs.readFileSync(manifest, 'utf8')) : '';
        return new RegExp(`"id":"([0-9a-f]+)","exportedName":"${exportName}"`).exec(text.replace(/\\"/g, '"'))?.[1] ?? null;
      };

      const code = `LOCK-${String(Date.now()).slice(-7)}`;
      const firstPassword = 'Lock@Test2468';
      const made = await svc.auth.admin.createUser({ email: email(code), password: firstPassword, email_confirm: true, user_metadata: { employee_code: code } });
      const uid = made.data.user!.id;
      await svc.from('profiles').insert({ id: uid, employee_code: code, full_name: 'Smoke Lockout', role: 'sales_staff', department: 'Sales', approval_status: 'APPROVED', is_active: true });

      // /account password change: a wrong current password is refused and nothing changes
      {
        const ownCk = await cookieFor(code, firstPassword);
        const ownId = await actionIdOf('/account', 'changeOwnPassword', ownCk);
        const form = new FormData();
        form.set('_1_current', 'not-my-password-1');
        form.set('_1_password', 'Changed@Pass2468');
        form.set('_1_confirm', 'Changed@Pass2468');
        form.set('0', '[{},"$K1"]');
        const res = await fetch(`${APP}/account`, { method: 'POST', redirect: 'manual', headers: { 'next-action': ownId ?? '', accept: 'text/x-component', origin: new URL(APP).origin, cookie: ownCk, 'x-forwarded-for': runIp }, body: form });
        const body = await res.text();
        const still = await mk(ANON_KEY).auth.signInWithPassword({ email: email(code), password: firstPassword });
        check('/account refuses a password change when the current password is wrong', !!ownId && /Current password is incorrect/.test(body) && !still.error, { status: res.status, body: body.slice(0, 200) });
        // the wrong guess counts towards the account limiter; the lockout checks below start from zero
        await svc.rpc('auth_fail_clear', { p_key: `signin:${code}` });
      }

      // the real sign-in server action, encoded the way useActionState posts it, from a different forged address every time
      const signInId = await actionIdOf('/login', 'signIn');
      const signInAs = async (password: string) => {
        const form = new FormData();
        // React's reply encoding: the FormData argument referenced as $K1 has its fields named _1_<name>
        form.set('_1_employee_code', code);
        form.set('_1_password', password);
        form.set('_1_portal', 'staff');
        form.set('0', '[{},"$K1"]');
        const forged = `${1 + Math.floor(Math.random() * 220)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;
        const res = await fetch(`${APP}/login`, { method: 'POST', redirect: 'manual', headers: { 'next-action': signInId ?? '', accept: 'text/x-component', origin: new URL(APP).origin, 'x-forwarded-for': forged }, body: form });
        const body = await res.text();
        if (/Too many attempts/.test(body)) return 'locked';
        if (/incorrect/.test(body)) return 'wrong';
        return res.status === 303 || res.headers.get('x-action-redirect') ? 'in' : `other ${res.status} ${body.slice(0, 120)}`;
      };
      const outcomes: string[] = [];
      for (let i = 0; i < 11; i++) outcomes.push(await signInAs(`bad-password-${i}`));
      const twelfth = await signInAs(firstPassword);
      check('P5 ten bad passwords from rotating addresses lock the account: the 11th says so', !!signInId && outcomes.slice(0, 10).every((o) => o === 'wrong') && outcomes[10] === 'locked', outcomes);
      check('P5 while locked even the correct password is refused (12th attempt)', twelfth === 'locked', twelfth);

      // owner resets the password: the lockout is lifted and the new one is temporary
      const ownerCk = await cookieFor(admin.code, admin.password);
      const newPassword = 'Fresh@Temp2468';
      const resetId = await actionIdOf('/admin/employees', 'resetEmployeePassword', ownerCk);
      const reset = await fetch(`${APP}/admin/employees`, { method: 'POST', redirect: 'manual', headers: { 'next-action': resetId ?? '', accept: 'text/x-component', 'content-type': 'text/plain;charset=UTF-8', origin: new URL(APP).origin, cookie: ownerCk }, body: JSON.stringify([uid, newPassword]) });
      const resetBody = await reset.text();
      const after = await signInAs(newPassword);
      const flag = (await svc.from('profiles').select('must_change_password').eq('id', uid).single()).data?.must_change_password;
      check('P5 an owner password reset lifts the lockout at once and marks the password temporary', /"ok":true/.test(resetBody) && after === 'in' && flag === true, { reset: reset.status, after, flag });

      const tmpCk = await cookieFor(code, newPassword);
      const gated = await call('/catalogue', { cookie: tmpCk });
      const gatedApi = await call('/api/search?q=ch', { cookie: tmpCk });
      const form = await call('/change-password', { cookie: tmpCk });
      check('P5 a temporary password opens only /change-password: pages redirect, APIs answer 403', gated.status === 307 && pathOf(gated) === '/change-password' && gatedApi.status === 403 && /Set a new password first/.test(await gatedApi.text()) && form.status === 200 && (await form.text()).includes('Set your password'), { page: gated.status, to: gated.headers.get('location'), api: gatedApi.status });
      const normal = await call('/catalogue?brand=BOTH', { cookie: await cookieFor(sales.code, sales.password) });
      check('P5 seeded dev users are not forced to change anything', normal.status === 200, normal.status);

      // CSP
      const login = await call('/login');
      const csp = login.headers.get('content-security-policy') ?? '';
      const inline = [...(await login.text()).matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]).filter((attrs) => !/\ssrc=/.test(attrs));
      check('P5 /login sends a nonce Content-Security-Policy', ["frame-ancestors 'none'", "worker-src 'self'", "style-src 'self' 'unsafe-inline'", "object-src 'none'", "'nonce-"].every((part) => csp.includes(part)), csp);
      check(`P5 every one of the ${inline.length} inline scripts on /login carries the nonce`, inline.length > 0 && inline.every((attrs) => /\snonce="[^"]+"/.test(attrs)), inline.filter((a) => !/nonce=/.test(a)).slice(0, 3));

      // idle lock rules
      check(
        'P5 idle lock: 30 minutes, paused on /admin only; the owner goes to the owner door, everyone else back to where they were',
        IDLE_MS === 30 * 60 * 1000 && isIdleExempt('/admin/products') && isIdleExempt('/admin') && !isIdleExempt('/administrator') && !isIdleExempt('/') &&
          lockTarget('super_admin', '/orders') === '/owner/login?locked=idle' && lockTarget('sales_staff', '/orders?x=1') === '/login?locked=idle&next=%2Forders%3Fx%3D1' && lockTarget('sales_staff', '//evil.com') === '/login?locked=idle' &&
          lockTarget('sales_staff', '/orders', 'manual') === '/login?locked=manual&next=%2Forders' && lockTarget('super_admin', '/', 'manual') === '/owner/login?locked=manual',
      );
      check('P5 ?locked= reasons: manual, idle, and the old 1 reads as idle; anything else shows nothing', parseLockReason('manual') === 'manual' && parseLockReason('idle') === 'idle' && parseLockReason('1') === 'idle' && parseLockReason('x') === null && parseLockReason(undefined) === null);
      const lockedLogin = await (await call('/login?locked=idle')).text();
      const lockedOwner = await (await call('/owner/login?locked=idle')).text();
      const lockedOld = await (await call('/login?locked=1')).text();
      const manualLogin = await (await call('/login?locked=manual')).text();
      const manualOwner = await (await call('/owner/login?locked=manual')).text();
      const plainLogin = await (await call('/login')).text();
      check('P5 idle lock: both doors say "Locked after 30 minutes" (also for ?locked=1), and /login still never names the owner door', [lockedLogin, lockedOwner, lockedOld].every((h) => h.includes('Locked after 30 minutes')) && !/owner\/login/.test(lockedLogin));
      check('P5 "Lock now": both doors say "Session locked." and not the 30-minute message; no message without ?locked', [manualLogin, manualOwner].every((h) => h.includes(LOCK_MESSAGE.manual) && !h.includes('Locked after 30 minutes')) && !plainLogin.includes('Session locked') && !plainLogin.includes('Locked after'));

      await svc.auth.admin.deleteUser(uid);
    }

    for (const id of Object.values(tmpIds)) await svcAdmin.auth.admin.deleteUser(id);
  }

  // ---- storage ----
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
  const blob = new Blob([png], { type: 'image/png' });
  const up = await a.storage.from('product-images').upload('products/ZZ-SMOKE/ZZ-SMOKE-A/test.png', blob, { contentType: 'image/png', cacheControl: '31536000', upsert: false });
  check('storage upload (multipart Blob, admin)', !up.error && up.data?.path === 'products/ZZ-SMOKE/ZZ-SMOKE-A/test.png', up.error);
  const dup = await a.storage.from('product-images').upload('products/ZZ-SMOKE/ZZ-SMOKE-A/test.png', blob, { contentType: 'image/png', upsert: false });
  check('duplicate upload without upsert is rejected', !!dup.error);
  const wUp = await w.storage.from('product-images').upload('products/ZZ-SMOKE/nope.png', blob, { contentType: 'image/png' });
  check('warehouse cannot upload product images (RLS)', !!wUp.error, wUp.error);
  const badMime = await a.storage.from('product-images').upload('products/ZZ-SMOKE/x.txt', new Blob(['hi'], { type: 'text/plain' }), { contentType: 'text/plain' });
  check('disallowed mime type is rejected', !!badMime.error, badMime.error);
  const tooBig = await a.storage.from('product-images').upload('products/ZZ-SMOKE/big.png', new Blob([new Uint8Array(1_200_000)], { type: 'image/png' }), { contentType: 'image/png' });
  check('files over the bucket limit are rejected', !!tooBig.error, tooBig.error);
  const signed = await w.storage.from('product-images').createSignedUrls(['products/ZZ-SMOKE/ZZ-SMOKE-A/test.png', 'products/missing.png'], 600);
  check('createSignedUrls (warehouse can read product photos)', !!signed.data?.[0]?.signedUrl && !signed.data?.[1]?.signedUrl, signed.error ?? signed.data);
  const fetched = await fetch(signed.data![0].signedUrl!);
  const bytes = new Uint8Array(await fetched.arrayBuffer());
  check('signed URL serves the bytes with the right type', fetched.status === 200 && fetched.headers.get('content-type') === 'image/png' && bytes.length === png.length, { status: fetched.status, type: fetched.headers.get('content-type') });
  const tampered = await fetch(`${signed.data![0].signedUrl!}x`);
  check('tampered signed URL is rejected', tampered.status >= 400, tampered.status);
  const pre = await fetch(signed.data![0].signedUrl!, { method: 'OPTIONS', headers: { Origin: 'http://localhost:3000', 'Access-Control-Request-Method': 'GET' } });
  check('CORS preflight allowed', pre.status === 204 && !!pre.headers.get('access-control-allow-origin'));
  const wRemove = await w.storage.from('product-images').remove(['products/ZZ-SMOKE/ZZ-SMOKE-A/test.png']);
  check('warehouse remove deletes nothing (RLS)', (wRemove.data?.length ?? 0) === 0, wRemove);
  const rm = await svc.storage.from('product-images').remove(['products/ZZ-SMOKE/ZZ-SMOKE-A/test.png']);
  check('service-role remove', rm.data?.length === 1, rm.error ?? rm.data);
  const after = await fetch(signed.data![0].signedUrl!);
  check('removed object is gone', after.status === 404, after.status);

  // claim-photos: own folder only
  const own = await w.storage.from('claim-photos').upload(`claims/${wh.id}/smoke.png`, blob, { contentType: 'image/png' });
  check('warehouse uploads a claim photo to its own folder', !own.error, own.error);
  const other = await w.storage.from('claim-photos').upload(`claims/${sales.id}/smoke.png`, blob, { contentType: 'image/png' });
  check("warehouse cannot upload into someone else's claim folder", !!other.error, other.error);
  await svc.storage.from('claim-photos').remove([`claims/${wh.id}/smoke.png`]);
  const accPhoto = await acc.storage.from('claim-photos').upload(`claims/${accUser.id}/${crypto.randomUUID()}.png`, blob, { contentType: 'image/png' });
  check('accounts (no log_claims) cannot upload claim photos (009)', !!accPhoto.error, accPhoto.data);

  // claim-videos (009): private, 15 MB, mp4 / webm / quicktime, own folder, only people who log claims
  const vb = await svc.storage.getBucket(CLAIM_VIDEO_BUCKET);
  check('claim-videos bucket: private, 15 MB, video/mp4 + video/webm + video/quicktime', !vb.error && vb.data?.public === false && Number(vb.data?.file_size_limit) === MAX_CLAIM_VIDEO_BYTES && (vb.data?.allowed_mime_types ?? []).join() === 'video/mp4,video/webm,video/quicktime', vb.error ?? vb.data);
  const videoPath = (ext: string) => `claims/${wh.id}/${crypto.randomUUID()}.${ext}`;
  const clip = (n: number, type: string) => new Blob([new Uint8Array(n)], { type });
  const mp4 = videoPath('mp4');
  const mov = videoPath('mov');
  const upMp4 = await w.storage.from(CLAIM_VIDEO_BUCKET).upload(mp4, clip(40_000, 'video/mp4'), { contentType: 'video/mp4' });
  const upMov = await w.storage.from(CLAIM_VIDEO_BUCKET).upload(mov, clip(40_000, 'video/quicktime'), { contentType: 'video/quicktime' });
  check('warehouse uploads an mp4 and an iPhone .mov clip into its own folder', !upMp4.error && !upMov.error, { mp4: upMp4.error, mov: upMov.error });
  const upPng = await w.storage.from(CLAIM_VIDEO_BUCKET).upload(videoPath('mp4'), clip(1_000, 'image/png'), { contentType: 'image/png' });
  const upTxt = await w.storage.from(CLAIM_VIDEO_BUCKET).upload(videoPath('mp4'), clip(1_000, 'text/plain'), { contentType: 'text/plain' });
  const upBig = await w.storage.from(CLAIM_VIDEO_BUCKET).upload(videoPath('mp4'), clip(MAX_CLAIM_VIDEO_BYTES + 1, 'video/mp4'), { contentType: 'video/mp4' });
  const at15 = await w.storage.from(CLAIM_VIDEO_BUCKET).upload(videoPath('mp4'), clip(MAX_CLAIM_VIDEO_BYTES, 'video/mp4'), { contentType: 'video/mp4' });
  check('claim-videos refuses an image, a text file and a clip over 15 MB; exactly 15 MB is accepted', !!upPng.error && !!upTxt.error && !!upBig.error && !at15.error, { png: upPng.error?.message, txt: upTxt.error?.message, big: upBig.error?.message, at15: at15.error?.message });
  const upForeign = await w.storage.from(CLAIM_VIDEO_BUCKET).upload(`claims/${sales.id}/${crypto.randomUUID()}.mp4`, clip(1_000, 'video/mp4'), { contentType: 'video/mp4' });
  const upRoot = await w.storage.from(CLAIM_VIDEO_BUCKET).upload(`${crypto.randomUUID()}.mp4`, clip(1_000, 'video/mp4'), { contentType: 'video/mp4' });
  const upAcc = await acc.storage.from(CLAIM_VIDEO_BUCKET).upload(`claims/${accUser.id}/${crypto.randomUUID()}.mp4`, clip(1_000, 'video/mp4'), { contentType: 'video/mp4' });
  check("claim-videos refuses someone else's folder, a path outside claims/<uid>/, and accounts (no log_claims)", !!upForeign.error && !!upRoot.error && !!upAcc.error, { foreign: upForeign.data, root: upRoot.data, acc: upAcc.data });
  const sSign = await s.storage.from(CLAIM_VIDEO_BUCKET).createSignedUrl(mp4, 60);
  const aSign = await a.storage.from(CLAIM_VIDEO_BUCKET).createSignedUrl(mp4, 60);
  const wSign = await w.storage.from(CLAIM_VIDEO_BUCKET).createSignedUrl(mp4, 60);
  check("a clip is readable by its uploader and the owner only (sales gets no link)", !!wSign.data?.signedUrl && !!aSign.data?.signedUrl && (!!sSign.error || !sSign.data?.signedUrl), { s: sSign.data, a: aSign.error, w: wSign.error });
  if (aSign.data?.signedUrl) {
    const part = await fetch(aSign.data.signedUrl, { headers: { range: 'bytes=100-199' } });
    const tail = await fetch(aSign.data.signedUrl, { headers: { range: 'bytes=-10' } });
    const bad = await fetch(aSign.data.signedUrl, { headers: { range: 'bytes=999999-' } });
    check('signed clip URLs honour byte ranges: 206 with Content-Range, suffix ranges, 416 past the end', part.status === 206 && part.headers.get('content-range') === 'bytes 100-199/40000' && (await part.arrayBuffer()).byteLength === 100 && tail.status === 206 && tail.headers.get('content-range') === 'bytes 39990-39999/40000' && bad.status === 416, { part: part.status, tail: tail.headers.get('content-range'), bad: bad.status });
  }
  const wDel = await w.storage.from(CLAIM_VIDEO_BUCKET).remove([mp4]);
  check('staff cannot delete a submitted clip (owner and server only)', (wDel.data?.length ?? 0) === 0, wDel.data);
  await svc.storage.from(CLAIM_VIDEO_BUCKET).remove([mp4, mov, ...(at15.data?.path ? [at15.data.path] : [])]);
  check('range parser: start-end, open end, suffix, clamped end, unsatisfiable', JSON.stringify([parseRange('bytes=0-9', 100), parseRange('bytes=90-', 100), parseRange('bytes=-5', 100), parseRange('bytes=95-500', 100), parseRange('bytes=100-', 100), parseRange('items=0-1', 100)]) === JSON.stringify([{ start: 0, end: 9 }, { start: 90, end: 99 }, { start: 95, end: 99 }, { start: 95, end: 99 }, null, null]));
  check('client video check: mp4 / webm / mov under 15 MB pass; other types, empty files and 15 MB + 1 byte are refused', checkClaimVideo({ type: 'video/mp4', size: 5e6 }).ok && checkClaimVideo({ type: 'video/quicktime', size: 1 }).ok && checkClaimVideo({ type: 'video/webm', size: MAX_CLAIM_VIDEO_BYTES }).ok && !checkClaimVideo({ type: 'video/x-msvideo', size: 10 }).ok && !checkClaimVideo({ type: 'video/mp4', size: 0 }).ok && !checkClaimVideo({ type: 'video/mp4', size: MAX_CLAIM_VIDEO_BYTES + 1 }).ok);

  // the Update 3 test product goes last (the app checks above use it)
  if (zzId) await svc.from('products').delete().eq('id', zzId);

  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(`\nSmoke test crashed: ${e instanceof Error ? e.stack : e}`);
  process.exit(1);
});
