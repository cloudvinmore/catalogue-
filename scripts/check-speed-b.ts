// Checks for Speed Batch B: the wake-up call, middleware's 30 s memory and the photo link changeover: npx tsx scripts/check-speed-b.ts
// No database and no network: `fetch` is answered here and anything it does not know fails the run. The real middleware and the
// real route are called, with tokens signed by a key made for this run. The clock is moved by hand.
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { generateKeyPairSync, randomUUID, sign as signBytes } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://check.supabase.test';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-check';
process.env.SUPABASE_IMAGE_TRANSFORMS = 'true';
process.env.TRUSTED_PROXY_HOPS = '1';

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage = AsyncLocalStorage; // Next sets this for its own storages
const load = createRequire(__filename);
load.cache[load.resolve('server-only')] = { exports: {} } as NodeJS.Module;

const HOUR = 60 * 60 * 1000;
const WINDOW = 9 * HOUR;
const start = Math.ceil(Date.now() / WINDOW) * WINDOW; // the first moment of a window
let clock = start;
Date.now = () => clock;

/** `after` collects what would run once the response has gone. */
let later: (() => Promise<unknown>)[] = [];
(load('next/server') as { after: unknown }).after = (task: () => Promise<unknown>) => void later.push(task);
const responseGone = async () => {
  const tasks = later;
  later = [];
  for (const task of tasks) await task();
};
/** The shared Data Cache, with its rule that a stale entry is handed out while a new one is made. */
const shared = new Map<string, { value: unknown; at: number }>();
(load('next/cache') as { unstable_cache: unknown }).unstable_cache =
  (read: () => Promise<unknown>, key: string[], { revalidate }: { revalidate: number }) =>
  async () => {
    const id = `${read}|${key.join('|')}`; // Next puts the function's text in the key too
    const hit = shared.get(id);
    assert.ok(!hit || clock - hit.at <= revalidate * 1000, 'a stale entry would mint a second link inside one window');
    if (hit) return hit.value;
    const value = await read();
    shared.set(id, { value, at: clock });
    return value;
  };
let cookieJar: { name: string; value: string }[] = [];
(load('next/headers') as { cookies: unknown }).cookies = async () => ({ getAll: () => cookieJar, set: () => undefined });

const { NextRequest } = load('next/server') as typeof import('next/server');
const { middleware } = load('../src/middleware') as typeof import('../src/middleware');
const gateCache = load('../src/lib/gate-cache') as typeof import('../src/lib/gate-cache');
const wake = load('../src/lib/wake') as typeof import('../src/lib/wake');
const route = load('../src/app/api/health/warm/route') as typeof import('../src/app/api/health/warm/route');
const { cachedSignedUrls, forgetSignedUrls } = load('../src/lib/signed-url-cache') as typeof import('../src/lib/signed-url-cache');
const { effectivePermissions } = load('../src/lib/auth/permissions') as typeof import('../src/lib/auth/permissions');

let checks = 0;
const eq = (actual: unknown, expected: unknown, what: string) => {
  assert.deepEqual(actual, expected, what);
  checks++;
};
const yes = (value: unknown, what: string) => {
  assert.ok(value, what);
  checks++;
};

// ---- A stand-in Supabase ------------------------------------------------------------------------------------------------------
type Person = { id: string; role: string; department: string | null; permissions: Record<string, boolean>; is_active: boolean; approval_status: string };
const people = new Map<string, Person>();
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'check', alg: 'ES256', use: 'sig', key_ops: ['verify'] };
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');

function token(id: string, session: string | null = randomUUID()) {
  const now = Math.floor(clock / 1000);
  const claims = { sub: id, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600, jti: randomUUID(), ...(session ? { session_id: session } : {}) };
  const body = `${b64({ alg: 'ES256', kid: 'check', typ: 'JWT' })}.${b64(claims)}`;
  return `${body}.${signBytes('sha256', Buffer.from(body), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}
const cookieOf = (jwt: string) => ({
  name: 'sb-check-auth-token',
  value: `base64-${b64({ access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(clock / 1000) + 3600, user: { id: 'x' } })}`,
});

let calls: { path: string; method: string }[] = [];
let broken = false; // the database does not answer
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  const method = init?.method ?? 'GET';
  assert.equal(url.host, 'check.supabase.test', `no other server is called (${url.host})`);
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (url.pathname === '/auth/v1/.well-known/jwks.json') return answer({ keys: [jwk] });
  calls.push({ path: url.pathname, method });
  if (broken) return answer({ message: 'connection refused' }, 503);
  const sub = JSON.parse(Buffer.from((headers.get('authorization') ?? '').split('.')[1] ?? 'e30', 'base64url').toString()).sub as string;
  const me = people.get(sub);
  if (url.pathname === '/auth/v1/user') return me ? answer({ id: sub, aud: 'authenticated', email: 'secret@staff.test' }) : answer({ msg: 'gone' }, 403);
  if (url.pathname === '/rest/v1/rpc/my_profile') return answer(me ? [me] : []);
  if (url.pathname === '/rest/v1/rpc/my_permissions') return answer(me?.permissions ?? {});
  if (url.pathname === '/rest/v1/rpc/can_self_approve_dealers') return answer(false);
  throw new Error(`unexpected call: ${method} ${url.pathname}`);
}) as typeof fetch;

const person = (role: string, permissions: Record<string, boolean> = {}, department: string | null = null): Person => {
  const p = { id: randomUUID(), role, department, permissions, is_active: true, approval_status: 'APPROVED' };
  people.set(p.id, p);
  return p;
};
const visit = async (pathname: string, jwt: string | null, extra: { name: string; value: string }[] = []) => {
  const cookies = [...(jwt ? [cookieOf(jwt)] : []), ...extra];
  const res = await middleware(new NextRequest(`https://app.test${pathname}`, { headers: { host: 'app.test', cookie: cookies.map((c) => `${c.name}=${c.value}`).join('; ') } }));
  const to = res.headers.get('location');
  return to ? new URL(to).pathname + new URL(to).search : res.status;
};
const profileReads = () => calls.filter((c) => c.path.endsWith('/my_profile')).length;
const DENIED = '/?denied=1';

async function middlewareChecks() {
  const owner = person('super_admin');
  const sales = person('sales_staff', { view_catalogue: true, manage_customers: true });
  const ownerToken = token(owner.id);
  const salesToken = token(sales.id);
  calls = [];

  eq([await visit('/admin', ownerToken), await visit('/admin/leads', ownerToken), await visit('/demand', ownerToken)], [200, 200, 200], 'the owner opens gated pages');
  eq(profileReads(), 1, 'three gated pages, one read');
  eq(await visit('/admin', salesToken), DENIED, "a salesperson never gets the owner's answer");
  eq(profileReads(), 2, 'they were read for themselves');
  eq([await visit('/admin', salesToken), await visit('/admin', salesToken)], [DENIED, DENIED], 'still refused');
  eq(profileReads(), 4, 'and a refusal is read again every time');
  eq([await visit('/demand', salesToken), await visit('/demand', salesToken)], [200, 200], 'their own page opens');
  eq(profileReads(), 5, 'from one read');
  eq(await visit('/admin', salesToken), DENIED, 'an answer kept for one gate does not open another');
  eq(profileReads(), 6, 'the other gate asked live');

  // A right just given works at once; a right just taken lasts 30 s here at most.
  calls = [];
  eq(await visit('/demand', salesToken), 200, 'open again');
  sales.role = 'manager';
  eq(await visit('/team', salesToken), 200, 'a new role opens its page straight away');
  sales.role = 'sales_staff';
  clock += gateCache.GATE_TTL_MS - 1;
  eq(await visit('/team', salesToken), 200, 'kept to the last millisecond of the 30 s');
  clock += 1;
  eq(await visit('/team', salesToken), DENIED, 'and not one longer');
  yes(gateCache.GATE_TTL_MS <= 30_000, '30 s at most');

  // Keyed by the token: a new sign-in, a refreshed token or no token never finds the old answer.
  const session = randomUUID();
  const first = token(owner.id, session);
  eq(await visit('/admin', first), 200, 'kept for this token');
  owner.is_active = false;
  eq(await visit('/admin', first), 200, 'within the 30 s middleware lets the request reach the page, which checks live');
  eq(await visit('/admin', token(owner.id, session)), DENIED, 'a refreshed token of the same session is read live');
  eq(await visit('/admin', token(owner.id)), DENIED, 'and so is a new session');
  eq(await visit('/admin', null), '/login?next=%2Fadmin', 'signed out: the door, whatever is kept');
  const [head, body, mac] = first.split('.');
  eq(await visit('/admin', `${head}.${body}.${mac.slice(0, -6)}AAAAAA`), '/login?next=%2Fadmin', 'a token with a false signature never reaches the memory');
  owner.is_active = true;

  // Fail closed.
  clock += 60_000;
  broken = true;
  eq(await visit('/admin', token(owner.id)), DENIED, 'the database does not answer: refused');
  broken = false;
  eq(await visit('/admin', token(owner.id)), 200, 'and that refusal was not kept');
  for (const change of [{ is_active: false }, { approval_status: 'PENDING' }] as Partial<Person>[]) {
    const p = Object.assign(person('super_admin'), change);
    eq(await visit('/admin', token(p.id)), DENIED, `refused: ${JSON.stringify(change)}`);
  }
  calls = [];
  const nameless = token(owner.id, null);
  eq([await visit('/admin', nameless), await visit('/admin', nameless), profileReads()], [200, 200, 2], 'a token without a session id is never kept');

  // Every gate, by the roles that hold it and one that does not.
  const ops = person('ops_staff', { view_catalogue: true, ops_warehouse: true }, 'Warehouse');
  const media = person('marketing_staff', { view_catalogue: true, manage_media: true });
  const opsToken = token(ops.id);
  const mediaToken = token(media.id);
  for (const round of ['read', 'kept']) {
    eq([await visit('/ops', opsToken), await visit('/account/ai-access', opsToken), await visit('/admin/products', opsToken), await visit('/team', opsToken)], [200, 200, DENIED, DENIED], `Operations (${round})`);
    eq([await visit('/admin/products', mediaToken), await visit('/admin/products/shades', mediaToken), await visit('/admin', mediaToken), await visit('/ops', mediaToken)], [200, DENIED, DENIED, DENIED], `Digital Marketing (${round})`);
  }

  // The memory itself.
  const sig = new Uint8Array([1, 2, 3]);
  const facts = { role: 'manager', flags: effectivePermissions('manager', null, {}) };
  for (const bad of [null, undefined, {}, { claims: { sub: 'a' }, signature: sig }, { claims: { session_id: 'b' }, signature: sig }, { claims: { sub: 'a', session_id: 'b' } }, { claims: { sub: 'a', session_id: 'b' }, signature: new Uint8Array() }]) {
    eq(gateCache.gateKey(bad), null, 'an incomplete token has no key');
  }
  const key = gateCache.gateKey({ claims: { sub: 'a', session_id: 'b' }, signature: sig })!;
  const others = [
    { claims: { sub: 'c', session_id: 'b' }, signature: sig },
    { claims: { sub: 'a', session_id: 'c' }, signature: sig },
    { claims: { sub: 'a', session_id: 'b' }, signature: new Uint8Array([1, 2, 4]) },
  ];
  gateCache.rememberGate(key, facts, 1000);
  for (const other of others) eq(gateCache.recallGate(gateCache.gateKey(other), 1000), null, 'person, session and signature all count');
  eq(gateCache.recallGate(key, 1000), facts, 'found by its own key');
  eq(gateCache.recallGate(key, 999), null, 'a clock that went backwards finds nothing');
  gateCache.rememberGate(null, facts, 1000);
  eq(gateCache.recallGate(null, 1000), null, 'no key, nothing kept');
  gateCache.rememberGate(key, facts, 1000);
  for (let i = 0; i < 600; i++) gateCache.rememberGate(`filler-${i}`, facts, 1000);
  eq([gateCache.recallGate(key, 1000), !!gateCache.recallGate('filler-599', 1000)], [null, true], 'the oldest make room for new ones');
}

async function wakeChecks() {
  // ---- The route ----
  const ME = person('sales_staff', { view_catalogue: true, view_mrp: true });
  const jwt = token(ME.id);
  const ask = (ip = '10.0.0.1') => route.GET(new Request('https://app.test/api/health/warm', { headers: { 'x-forwarded-for': ip } }));
  cookieJar = [cookieOf(jwt)];
  calls = [];
  const res = await ask();
  eq([res.status, await res.text(), [...res.headers.keys()].sort()], [204, '', ['cache-control', 'x-robots-tag']], 'an empty answer with two headers');
  eq([res.headers.get('cache-control'), res.headers.get('x-robots-tag')], ['private, no-store', 'noindex, nofollow'], 'never stored, never indexed');
  eq(calls.map((c) => c.path).sort(), ['/auth/v1/user', '/rest/v1/rpc/can_self_approve_dealers', '/rest/v1/rpc/my_permissions', '/rest/v1/rpc/my_profile'], 'it wakes Auth and the database API');
  yes(calls.every((c) => c.method === 'GET'), 'with reads only (a GET runs in a read-only transaction)');
  people.delete(ME.id);
  eq([(await ask('10.0.0.2')).status, await (await ask('10.0.0.2')).text()], [401, ''], 'an account that is gone: 401, no words');
  people.set(ME.id, ME);
  broken = true;
  yes([204, 401].includes((await ask('10.0.0.3')).status), 'a failure is silent');
  broken = false;
  cookieJar = [];
  calls = [];
  eq([(await ask('10.0.0.4')).status, calls.length], [401, 0], 'no session: nothing is called');
  cookieJar = [cookieOf(jwt)];
  for (let i = 0; i < 12; i++) await ask('10.0.0.5');
  calls = [];
  eq([(await ask('10.0.0.5')).status, calls.length], [204, 0], 'past 12 a minute from one address it does nothing');
  eq(Object.keys(route).filter((k) => /^(POST|PUT|PATCH|DELETE)$/.test(k)), [], 'GET only');

  // ---- Who reaches it ----
  eq(await visit(wake.WAKE_PATH, null), 401, 'signed out: refused before the route');
  eq(await visit(wake.WAKE_PATH, jwt), 200, 'signed in: passes');
  const presenting = (expiry: number) => [{ name: 'indfurn_present', value: `present:none:BOTH:${ME.id}:${expiry}.x` }];
  const soon = Math.floor(clock / 1000) + 600;
  eq([await visit(wake.WAKE_PATH, jwt, presenting(soon)), await visit('/api/pending/counts', jwt, presenting(soon))], [200, 403], 'a presented tablet may wake, and still nothing else');
  eq(await visit(wake.WAKE_PATH, jwt, presenting(1)), 401, 'an ended presentation may not');

  // ---- When the browser calls ----
  let online = true;
  let sent = 0;
  let t = 1_000_000;
  const w = wake.createWaker({ now: () => t, online: () => online, send: () => void sent++ });
  const away = (ms: number) => {
    w.left();
    t += ms;
    w.back();
    return sent;
  };
  w.back();
  eq(sent, 0, 'opening the app sends nothing');
  eq([away(1000), away(24_999)], [0, 0], 'a quick switch sends nothing');
  eq(away(25_000), 1, 'away 25 s: one call');
  w.back();
  w.back();
  eq(sent, 1, 'visible and focus together are one return');
  for (let i = 0; i < 200; i++) away(100);
  eq(sent, 1, 'switching quickly 200 times sends nothing');
  w.left();
  t += 10_000;
  w.left();
  t += 15_000;
  w.back();
  eq(sent, 2, 'hiding after losing focus does not restart the clock');
  online = false;
  eq(away(60_000), 2, 'offline: nothing');
  online = true;
  w.back();
  eq(sent, 3, 'the network returning counts as the return');
  w.left();
  t -= 5000;
  w.back();
  eq(sent, 3, 'a clock that went backwards sends nothing');
  yes(wake.AWAY_MS >= 25_000 && wake.WAKE_GAP_MS >= 25_000, 'never more than one call in 25 s');

  // ---- Where it is mounted ----
  const root = path.join(__dirname, '..', 'src');
  const users = (fs.readdirSync(root, { recursive: true, encoding: 'utf8' }) as string[])
    .filter((f) => f.endsWith('.tsx') && fs.readFileSync(path.join(root, f), 'utf8').includes('<WakeConnection'))
    .map((f) => f.replaceAll('\\', '/'))
    .sort();
  eq(users, ['app/(dealer-app)/dealer/layout.tsx', 'app/(internal)/layout.tsx'], 'the two signed-in shells only: no door, no public ID card');
}

async function photoChecks() {
  let running = 0;
  let most = 0;
  const signed: { path: string; expiresAt: number; width: number | null }[] = [];
  let refuse: (p: string) => 'error' | 'throw' | null = () => null;
  const link = (p: string, s: number, width: number | null) => {
    signed.push({ path: p, expiresAt: clock + s * 1000, width });
    return `https://check.supabase.test/${width ? 'render/image' : 'object'}/sign/${p}?n=${signed.length}`;
  };
  const from = {
    createSignedUrls: async (paths: string[], s: number) => ({ data: paths.map((p) => ({ path: p, signedUrl: p.includes('gone') ? null : link(p, s, null) })), error: null }),
    createSignedUrl: async (p: string, s: number, { transform }: { transform: { width: number } }) => {
      most = Math.max(most, ++running);
      await new Promise((r) => setImmediate(r));
      running--;
      const no = refuse(p);
      if (no === 'throw') throw new Error('network');
      return no ? { data: null, error: { message: 'Too many requests' } } : { data: { signedUrl: link(p, s, transform.width) }, error: null };
    },
  };
  const expiryOf = (url: string) => signed[Number(new URL(url).searchParams.get('n')) - 1].expiresAt;
  const names = (tag: string, n: number) => Array.from({ length: n }, (_, i) => `products/${tag}-${i}.webp`);
  const get = (paths: string[], preset?: 'thumb' | 'banner-phone') => cachedSignedUrls('product-images', paths, from, { preset });
  const quiet = async <T>(run: () => Promise<T>) => {
    const { error, warn } = console;
    console.error = console.warn = () => undefined; // refusals below are logged on purpose
    try {
      return await run();
    } finally {
      console.error = error;
      console.warn = warn;
    }
  };

  // ---- 24 at a time, and refusals ----
  clock = start + WINDOW + HOUR;
  const sixty = names('many', 60);
  eq([Object.keys(await get(sixty, 'thumb')).length, most], [60, 24], '60 small photos, 24 at a time');
  refuse = (p) => (p.endsWith('-3.webp') ? 'throw' : p.endsWith('-5.webp') ? 'error' : null);
  const some = await quiet(() => get(names('some', 30), 'thumb'));
  eq(Object.values(some).filter((u) => u.includes('/object/')).length, 2, 'two that fail get the ordinary link, the other 28 stay small');
  let asked = 0;
  refuse = () => (asked++, 'error');
  const none = await quiet(() => get(names('limit', 100), 'thumb'));
  eq([Object.values(none).filter((u) => u.includes('/object/')).length, asked], [100, 24], 'a rate limit: ordinary links for all, and Storage is not asked 76 more times');
  refuse = () => null;
  eq(later.length, 0, 'early in a window nothing is renewed');

  // ---- The changeover ----
  clock = start + 2 * WINDOW + HOUR;
  const P = ['products/a.webp', 'products/b.webp'];
  const now = await get(P, 'thumb');
  const full = await get(P);
  clock = start + 3 * WINDOW - 1.5 * HOUR - 1000;
  await get(P, 'thumb');
  eq(later.length, 0, 'nothing yet 1.5 h and a second before the end');
  clock += 2000;
  let before = signed.length;
  eq(await get(P, 'thumb'), now, 'then the same links are served');
  eq([signed.length, later.length], [before, 1], 'at once: signing waits until the response has gone');
  await get(P, 'thumb');
  eq(later.length, 1, 'a second visitor does not start it again');
  await responseGone();
  eq(signed.length, before + 2, "the next window's two links are signed");
  eq(await get(P, 'thumb'), now, "this window's links stay until it ends");
  eq(later.length, 0, 'and nothing is left to renew');
  await get(P);
  await responseGone();

  clock = start + 3 * WINDOW;
  before = signed.length;
  const next = await get(P, 'thumb');
  eq(signed.length, before, 'the first visitor of the new window waits for nothing');
  yes(P.every((p) => next[p] !== now[p] && next[p].includes('/render/image/')), 'new links, still the small size');
  const nextFull = await get(P);
  yes(P.every((p) => nextFull[p] !== full[p] && nextFull[p].includes('/object/')), 'and originals stay originals');
  eq(signed.length, before, 'also without signing');
  forgetSignedUrls('product-images', P);
  clock = start + 4 * WINDOW - 1;
  eq(await get(P, 'thumb'), next, 'another server, at the last moment: the same shared link, not a new one');
  later = [];

  // ---- Never expired, over three days of visits, for both kinds of bucket ----
  for (const [bucket, windowH, signH] of [['product-images', 9, 12], ['staff-avatars', 3, 4]] as const) {
    let least = Infinity;
    const perWindow = new Map<number, Set<string>>();
    for (let m = 0; m < 72 * 60; m += 7) {
      clock = start + 10 * WINDOW + m * 60_000;
      const url = (await cachedSignedUrls(bucket, ['products/days.webp'], from))['products/days.webp'];
      least = Math.min(least, expiryOf(url) - clock);
      const w = Math.floor(clock / (windowH * HOUR));
      perWindow.set(w, (perWindow.get(w) ?? new Set()).add(url));
      if (m % 3 === 0) forgetSignedUrls(bucket, ['products/days.webp']); // as if another server answered
      await responseGone();
    }
    yes(least >= (signH - windowH) * HOUR, `${bucket}: a link handed out always has ${signH - windowH} h left`);
    yes([...perWindow.values()].every((urls) => urls.size === 1), `${bucket}: one link per window, so one download`);
  }

  // ---- A photo that cannot be signed early ----
  clock = start + 21 * WINDOW - HOUR;
  await get(['products/late.webp'], 'thumb');
  refuse = () => 'error';
  await quiet(responseGone);
  await get(['products/late.webp'], 'thumb');
  eq(later.length, 0, 'a refused renewal is left alone for 5 minutes');
  clock += 5 * 60_000;
  refuse = () => null;
  const late = await get(['products/late.webp'], 'thumb');
  eq([later.length, late['products/late.webp'].includes('/render/image/')], [1, true], 'then tried again, and the screen never noticed');
  await responseGone();
  await quiet(() => get(['products/gone.webp']));
  eq(later.length, 0, 'a missing file is not renewed');

  // ---- Forgetting a deleted photo ----
  shared.clear();
  before = signed.length;
  forgetSignedUrls('product-images', ['products/late.webp']);
  await get(['products/late.webp'], 'thumb');
  await responseGone();
  eq(signed.length, before + 2, 'a deleted photo is forgotten in this window and the next');
}

async function main() {
  await middlewareChecks();
  await wakeChecks();
  await photoChecks();
  console.log(`ok: ${checks} checks`);
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
