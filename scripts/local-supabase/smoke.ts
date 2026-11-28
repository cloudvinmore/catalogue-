/**
 * `npm run local:smoke` — exercises the running local Supabase through the real supabase-js client
 * (the same calls the app makes): auth, embedded selects, RPC, RLS/price isolation, storage.
 */
import { createClient } from '@supabase/supabase-js';
import { parseEmployeeQr, buildStaffCardText } from '../../src/lib/auth/employee';
import { normalizeBloodGroup, normalizePhone, employeeSchema } from '../../src/lib/validation/employee';
import { ANON_KEY, API_URL, DEV_USERS, SERVICE_ROLE_KEY } from './config';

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
  check('IN1026 signs in with its password', !!thLogin.data.session, thLogin.error);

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
