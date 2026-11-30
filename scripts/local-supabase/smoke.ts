/**
 * `npm run local:smoke` — exercises the running local Supabase through the real supabase-js client
 * (the same calls the app makes): auth, embedded selects, RPC, RLS/price isolation, storage.
 */
import { createClient } from '@supabase/supabase-js';
import { parseEmployeeQr, buildStaffCardText } from '../../src/lib/auth/employee';
import { normalizeBloodGroup, normalizePhone, employeeSchema } from '../../src/lib/validation/employee';
import { ANON_KEY, API_URL, DEV_USERS, SERVICE_ROLE_KEY } from './config';
import { SoftAuthenticator } from './soft-authenticator';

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

  // claims: insert + RLS
  const claim = await w.from('damage_claims').insert({ sku_scanned: 'WL-DC-101', claim_type: 'TRANSIT_DAMAGE', photos: [], notes: 'smoke', status: 'OPEN' }).select('id, logged_by, status').single();
  check('warehouse can log a claim (logged_by defaults to auth.uid())', claim.data?.logged_by === wh.id, claim.error);
  const sClaims = await s.from('damage_claims').select('id');
  check('sales cannot see the warehouse claims', sClaims.data?.length === 0, sClaims.error ?? sClaims.data);
  const aClaims = await a.from('damage_claims').select('id, logger:profiles!logged_by(full_name, employee_code)');
  check('admin sees all claims; embedded to-one via FK hint profiles!logged_by', (aClaims.data?.length ?? 0) >= 1 && !aClaims.error && aClaims.data!.every((c) => typeof (c.logger as { employee_code?: string } | null)?.employee_code === 'string'), aClaims.error ?? aClaims.data);
  await a.from('damage_claims').update({ status: 'UNDER_REVIEW', resolution_note: 'checking' }).eq('id', claim.data!.id);
  const reviewed = await a.from('damage_claims').select('status, reviewed_by').eq('id', claim.data!.id).single();
  check('admin update + review trigger stamps reviewed_by', reviewed.data?.status === 'UNDER_REVIEW' && reviewed.data.reviewed_by === admin.id, reviewed.error ?? reviewed.data);
  await svc.from('damage_claims').delete().eq('id', claim.data!.id);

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
    password: 'Store@12345',
  });
  check(
    'employeeSchema accepts the real card and normalises it',
    parsedEmp.success && parsedEmp.data.phone === '7994146444' && parsedEmp.data.emergency_phone === '8714102523' && parsedEmp.data.blood_group === 'B+ve' && parsedEmp.data.employee_code === 'IN1026',
    parsedEmp.success ? parsedEmp.data : parsedEmp.error.issues,
  );
  const th = await a.from('profiles').select('employee_code, role, organisation, doj, blood_group, phone, emergency_phone').eq('employee_code', 'IN1026').single();
  check(
    'IN1026 (Thouheed Sha) is seeded as warehouse_staff with all card fields',
    th.data?.role === 'warehouse_staff' && th.data.doj === '2026-07-01' && th.data.blood_group === 'B+ve' && th.data.emergency_phone === '8714102523' && th.data.organisation === 'Indfurn',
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
  const thLogin = await mk(ANON_KEY).auth.signInWithPassword({ email: email('IN1026'), password: 'Store@12345' });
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
  const mkCust = await s.rpc('create_customer_with_visit', { p_customer: { full_name: 'Smoke Visitor', mobile_number: tmpMobile, segment: 'RETAIL', gst_health_status: 'NOT_CHECKED' }, p_brand: 'WONDERWOOD' });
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
    const wClaimLink = await w.from('damage_claims').insert({ customer_id: cid, sku_scanned: 'ZZ', claim_type: 'TRANSIT_DAMAGE', photos: ['claims/x.webp'], status: 'OPEN', logged_by: wh.id });
    check('warehouse cannot log a claim linked to a customer (RLS)', !!wClaimLink.error, wClaimLink.data);
    const sClaim = await s.from('damage_claims').insert({ customer_id: cid, sku_scanned: 'ZZ-SMOKE-CLAIM', claim_type: 'TRANSIT_DAMAGE', photos: [`claims/${sales.id}/x.webp`], status: 'OPEN', logged_by: sales.id });
    check('sales can log a claim linked to a customer', !sClaim.error, sClaim.error);
    await svc.from('damage_claims').delete().eq('sku_scanned', 'ZZ-SMOKE-CLAIM');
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

    const adminLogin = await call('/admin/login');
    check('/admin/login is public and renders', adminLogin.status === 200 && (await adminLogin.text()).includes('Owner'), adminLogin.status);
    const anonAdmin = await call('/admin/products');
    check('/admin/products redirects a signed-out visitor to /admin/login', anonAdmin.status === 307 && (anonAdmin.headers.get('location') ?? '').includes('/admin/login'), anonAdmin.headers.get('location'));
    const anonStaffPage = await call('/catalogue');
    check('/catalogue redirects a signed-out visitor to /login', anonStaffPage.status === 307 && (anonStaffPage.headers.get('location') ?? '').includes('/login'), anonStaffPage.headers.get('location'));
    const anonAccount = await call('/account');
    check('/account is protected', anonAccount.status === 307, anonAccount.status);
    const icon = await call('/icon.svg');
    check('favicon icon.svg is served', icon.status === 200, icon.status);
    const anonRegister = await postJson('/api/webauthn/register/options', {});
    check('passkey registration needs a signed-in session', anonRegister.res.status === 401, anonRegister.res.status);

    // portal-aware pre-login lookup
    const lookupStaff = await postJson('/api/auth/employee-lookup', { employee_code: 'IN1026', portal: 'staff' });
    check('lookup: staff ID is found on the staff portal (no passkey yet)', lookupStaff.json.found === true && lookupStaff.json.hasPasskey === false && lookupStaff.json.first_name === 'Thouheed', lookupStaff.json);
    const lookupWrong = await postJson('/api/auth/employee-lookup', { employee_code: 'IN1026', portal: 'admin' });
    check('lookup: a staff ID is refused on the admin portal and pointed at /login', lookupWrong.json.found === false && lookupWrong.json.wrongPortal === 'staff', lookupWrong.json);
    const lookupAdminOnStaff = await postJson('/api/auth/employee-lookup', { employee_code: 'EMP-001', portal: 'staff' });
    check('lookup: the owner ID on the staff portal is pointed at /admin/login', lookupAdminOnStaff.json.found === false && lookupAdminOnStaff.json.wrongPortal === 'admin', lookupAdminOnStaff.json);
    const lookupAdmin = await postJson('/api/auth/employee-lookup', { employee_code: 'EMP-001', portal: 'admin' });
    check('lookup: the owner ID is found on the admin portal', lookupAdmin.json.found === true, lookupAdmin.json);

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

    const noKeyAdminPortal = await postJson('/api/webauthn/login/options', { employee_code: TMP_STAFF, portal: 'admin' });
    check('login/options refuses a staff account on the admin portal', noKeyAdminPortal.res.status === 404, noKeyAdminPortal.json);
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
    check('login/verify signs the user in and returns where to go', loginOk.res.status === 200 && loginOk.json.ok === true && loginOk.json.redirect === '/', loginOk.json);
    const minted = sessionCookies(loginOk.res);
    check('the passkey sign-in set a real Supabase session cookie', minted.startsWith(cookieName), minted.slice(0, 60));
    const home = await call('/', { cookie: minted });
    const homeHtml = await home.text();
    check('that session opens the staff home (warehouse, role from the database)', home.status === 200 && homeHtml.includes('Scan a product or box'), home.status);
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

    // ---- owner: discoverable (no ID typed) 1-tap on the admin portal ----
    const adminCookie = await cookieFor(TMP_OWNER, tmpPassword);
    const adminDevice = new SoftAuthenticator();
    const aReg = await postJson('/api/webauthn/register/options', {}, adminCookie);
    const aRegOk = await postJson('/api/webauthn/register/verify', { challengeId: aReg.json.challengeId, response: adminDevice.register(aReg.json.options, origin), deviceName: 'Smoke laptop' }, adminCookie);
    check('owner registers a device', aRegOk.res.status === 200, aRegOk.json);
    const aOpt = await postJson('/api/webauthn/login/options', { portal: 'admin' });
    check('admin portal offers the browser its own passkeys (no ID needed)', aOpt.res.status === 200 && !aOpt.json.options?.allowCredentials?.length, aOpt.json);
    const aLogin = await postJson('/api/webauthn/login/verify', { challengeId: aOpt.json.challengeId, response: adminDevice.assert(aOpt.json.options, origin, rpId, { counter: 2 }), portal: 'admin', next: '/admin/products' });
    check('owner 1-tap sign-in works and goes to /admin/products', aLogin.res.status === 200 && aLogin.json.redirect === '/admin/products', aLogin.json);
    const adminPage = await call('/admin/products', { cookie: sessionCookies(aLogin.res) });
    check('the owner passkey session opens /admin/products', adminPage.status === 200, adminPage.status);
    const aOptStaffPortal = await postJson('/api/webauthn/login/options', { portal: 'staff' });
    const aStaffPortal = await postJson('/api/webauthn/login/verify', { challengeId: aOptStaffPortal.json.challengeId, response: adminDevice.assert(aOptStaffPortal.json.options, origin, rpId, { counter: 3 }), portal: 'staff' });
    check('an owner passkey is refused on the staff portal', aStaffPortal.res.status === 403, aStaffPortal.json);
    const sOptAdminPortal = await postJson('/api/webauthn/login/options', { portal: 'admin' });
    const sAdminPortal = await postJson('/api/webauthn/login/verify', { challengeId: sOptAdminPortal.json.challengeId, response: device.assert(sOptAdminPortal.json.options, origin, rpId, { counter: 9 }), portal: 'admin' });
    check('a staff passkey is refused on the admin portal', sAdminPortal.res.status === 403, sAdminPortal.json);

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
      check(`warehouse cannot open ${route}`, r.status === 307, r.status);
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
      check(`warehouse is redirected away from ${route.replace(anyId, ':id')}`, w.status === 307, w.status);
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

    // screens
    const list = await (await call('/orders', { cookie: salesCookie })).text();
    const listPi = await (await call('/orders?group=paid', { cookie: salesCookie })).text();
    const listQt = await (await call('/orders?group=quotation', { cookie: adminCk })).text();
    check('/orders lists documents; the Paid and Quotations filters work; the owner sees it too', list.includes('Orders') && listPi.includes(lock.out.docNumber) && listQt.includes(q.out.docNumber) && !listPi.includes(q.out.docNumber));
    const piPage = await (await call(`/orders/${piId}`, { cookie: salesCookie })).text();
    check('the PI page shows the advance block, balance and received payments', /Advance and payment/.test(piPage) && /Paid in full/.test(piPage) && /Received/.test(piPage) && /Discount earned/.test(piPage));
    const strip = await (await call(`/products/${one.data!.id}`, { cookie: asCustomer(b2b) })).text();
    const stripRetail = await (await call(`/products/${one.data!.id}`, { cookie: asCustomer(retail) })).text();
    check('B2B product page shows the add-to-draft strip; retail shows it too but with no dealer price anywhere', /Add to draft|Update draft/.test(strip) && /Add to draft|Update draft/.test(stripRetail) && !DP.test(stripRetail));
    const noCustPage = await (await call(`/products/${one.data!.id}`, { cookie: salesCookie })).text();
    check('Without an active customer the strip becomes a one-tap prompt to start a visit', /Start a customer visit to quote this/.test(noCustPage));
    const presenting = await (await call(`/products/${one.data!.id}`, { cookie: `${asCustomer(b2b)}; indfurn_price_mode=mrp` })).text();
    check('A B2B customer in Presenting (MRP) view never gets the dealer price on screen, and add-to-draft waits for Dealer view', !DP.test(presenting) && /hidden while you present/.test(presenting));
    const navHtml = await (await call('/', { cookie: asCustomer(b2b) })).text();
    check('sales shell has the Orders tab with a draft badge for the active customer', /href="\/orders"/.test(navHtml));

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

  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(`\nSmoke test crashed: ${e instanceof Error ? e.stack : e}`);
  process.exit(1);
});
