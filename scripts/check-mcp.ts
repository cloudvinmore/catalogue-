// Checks for /api/mcp, the ChatGPT sign-in and who may ask for access (066, 067): npx tsx scripts/check-mcp.ts. No database and no network: `fetch` is answered here, and anything it does
// not know fails the run. The real middleware and the real route are called.
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import sharp from 'sharp';

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://check.supabase.test';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-check';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-check';
process.env.NEXT_PUBLIC_APP_URL = 'https://app.indfurn.test';
process.env.VISIT_COOKIE_SECRET = 'a-secret-for-this-check-only-0123456789';

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage = AsyncLocalStorage; // Next sets this for its own storages
const load = createRequire(__filename);
load.cache[load.resolve('server-only')] = { exports: {} } as NodeJS.Module;
// `after` and the Data Cache need a running Next server: run the first at once, leave the second out.
const waiting: Promise<unknown>[] = [];
(load('next/server') as { after: unknown }).after = (task: () => Promise<unknown>) => void waiting.push(task());
(load('next/cache') as { unstable_cache: unknown }).unstable_cache = (read: unknown) => read;

const token = load('../src/lib/mcp/token') as typeof import('../src/lib/mcp/token');
const scopes = load('../src/lib/mcp/scopes') as typeof import('../src/lib/mcp/scopes');
const scrub = load('../src/lib/mcp/scrub') as typeof import('../src/lib/mcp/scrub');
const format = load('../src/lib/mcp/format') as typeof import('../src/lib/mcp/format');
const tools = load('../src/lib/mcp/tools') as typeof import('../src/lib/mcp/tools');
const snippets = load('../src/lib/mcp/snippets') as typeof import('../src/lib/mcp/snippets');
const { MCP_FUNCTIONS } = load('../src/lib/mcp/data') as typeof import('../src/lib/mcp/data');
const { KEY_LIMIT } = load('../src/lib/mcp/auth') as typeof import('../src/lib/mcp/auth');
const { RPC, MODERN, LEGACY } = load('../src/lib/mcp/protocol') as typeof import('../src/lib/mcp/protocol');
const { toThumbnail } = load('../src/lib/mcp/thumbnails') as typeof import('../src/lib/mcp/thumbnails');
const route = load('../src/app/api/mcp/route') as typeof import('../src/app/api/mcp/route');
const { middleware } = load('../src/middleware') as typeof import('../src/middleware');
const { NextRequest } = load('next/server') as typeof import('next/server');
const nav = load('../src/lib/nav') as typeof import('../src/lib/nav');
const access = load('../src/lib/mcp/access') as typeof import('../src/lib/mcp/access');
const activity = load('../src/lib/mcp/activity') as typeof import('../src/lib/mcp/activity');
const log = load('../src/lib/mcp/log') as typeof import('../src/lib/mcp/log');
const oauth = load('../src/lib/mcp/oauth') as typeof import('../src/lib/mcp/oauth');
const photoLink = load('../src/lib/mcp/photo-link') as typeof import('../src/lib/mcp/photo-link');
const { resolveCategories } = load('../src/lib/mcp/categories') as typeof import('../src/lib/mcp/categories');
const { effectivePermissions } = load('../src/lib/auth/permissions') as typeof import('../src/lib/auth/permissions');
const keyInput = load('../src/lib/mcp/key-input') as typeof import('../src/lib/mcp/key-input');
const photoRoute = load('../src/app/api/ai/photo/[token]/route') as typeof import('../src/app/api/ai/photo/[token]/route');
const tokenRoute = load('../src/app/api/ai/oauth/token/route') as typeof import('../src/app/api/ai/oauth/token/route');
const resourceRoute = load('../src/app/.well-known/oauth-protected-resource/api/mcp/route') as typeof import('../src/app/.well-known/oauth-protected-resource/api/mcp/route');
const serverRoute = load('../src/app/.well-known/oauth-authorization-server/route') as typeof import('../src/app/.well-known/oauth-authorization-server/route');

let checks = 0;
const eq = (actual: unknown, expected: unknown, what: string) => {
  assert.deepEqual(actual, expected, what);
  checks++;
};
const yes = (value: unknown, what: string) => {
  assert.ok(value, what);
  checks++;
};
const root = path.join(__dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');

// ---- What the pretend database holds: every free-text field carries something that must never come out -------------------
const ID = (n: number) => `9876543${n}-9876-4321-8765-987654321098`; // digits that look like a mobile inside an id
const LEAKS = 'MRP 12,500 Rs. 9,000/- ₹4,500 call 9847012345 +91 98470 12345 32AABCH1234A1Z5 raj@example.com';
const product = (n: number, over: Record<string, unknown> = {}) => ({
  id: ID(n),
  sku_code: `GN-CAF-${n}`,
  name: `Alexa chair ${LEAKS}`,
  brand: 'WESTLA',
  categories: ['Dining chairs', `Cafe ${LEAKS}`],
  is_active: true,
  visual_tags: `curved back, brass legs ${LEAKS}`,
  availability: 'Ready stock',
  specs: { dimensions: 'W 45 x D 52 x H 80 cm', material: `Metal ${LEAKS}`, moq: '6', packing: '4 per carton', manufacturer: 'Secret Maker', rate_note: 'x' },
  variants: [
    { color_name: 'Black', variant_sku: `GN-CAF-${n}-BLK`, is_active: true, is_main: true, out: false, photo: `products/secret/${n}.webp`, photo_2: `products/secret/${n}-side.webp`, photo_count: 3 },
    { color_name: `Teak ${LEAKS}`, variant_sku: `GN-CAF-${n}-TEK`, is_active: true, is_main: false, out: true, photo: null },
    { color_name: 'Old red', variant_sku: `GN-CAF-${n}-RED`, is_active: false, is_main: false, out: false, photo: null },
  ],
  words_matched: 2,
  // Columns that should never be in the answer; if the database ever sent them, the formatter must still drop them.
  mrp_price: 12500, dp_price: 9000, price_delta: 100, gst_rate: 18,
  ...over,
});
const DB: Record<string, unknown> = {
  mcp_catalogue_taxonomy: {
    live: 198, hidden: 4, brands: [{ name: 'WESTLA', live: 100, hidden: 1 }], categories: [{ name: `Chairs ${LEAKS}`, live: 90, hidden: 2 }, ...['Centre Table', 'Dining Table', 'Side Table'].map((name) => ({ name, live: 5, hidden: 1 }))],
    colours: [{ name: 'Black', products: 50 }], availability: [{ name: 'Ready stock', products: 150 }, { name: null, products: 3 }],
  },
  mcp_catalogue_search: { total: 40, items: [product(0), product(1, { is_active: false })] },
  mcp_catalogue_health: {
    total: { name: 'All', live: 10, ready: 5, limited: 1, made_to_order: 1, out_of_stock: 2, not_recorded: 1, hidden: 3, missing_photos: 1, missing_dimensions: 4, missing_specs: 5, mrp_price: 5 },
    brands: [{ name: 'WESTLA', live: 10, ready: 5, limited: 1, made_to_order: 1, out_of_stock: 2, not_recorded: 1, hidden: 3, missing_photos: 1, missing_dimensions: 4, missing_specs: 5 }],
    categories: [
      { name: `Chairs ${LEAKS}`, live: 4, ready: 1, limited: 0, made_to_order: 0, out_of_stock: 3, not_recorded: 0, hidden: 0, missing_photos: 0, missing_dimensions: 0, missing_specs: 0 },
      { name: 'Lone bench', live: 1, ready: 0, limited: 0, made_to_order: 0, out_of_stock: 1, not_recorded: 0, hidden: 0, missing_photos: 0, missing_dimensions: 0, missing_specs: 0 },
    ],
  },
  mcp_sales_briefing: {
    visits: { total: 9, showroom: 4, expo: 3, phone: 1, field: 1 }, quotations: 5, active_staff: 1,
    top_products: [{ name: 'Alexa chair', sku_code: 'GN-1', brand: 'GENERAL', pieces: 24, quotations: 3 }], team: [{ name: 'Asha', visits: 4, quotations: 2 }],
  },
  mcp_pending_summary: { products_to_approve: 2, products_waiting_for_pricing: 1, live_products_missing: { colour_photos: 3, moq: 4, packing: 5, availability: 0 } },
  mcp_complaints_summary: {
    open: 2, high_priority: 1, by_status: { REGISTERED: 1, PICKED_UP: 1 },
    tickets: [
      { ticket_no: 'C-2026-0001', firm: `Firm ${LEAKS}`, product: `Sofa ${LEAKS}`, status: 'PICKED_UP', priority: 'HIGH', age_days: 6, open_with: ['ops_receiving'], approved_cost: 900 },
      { ticket_no: 'C-2026-0002', firm: 'Firm', product: null, status: 'REGISTERED', priority: 'NORMAL', age_days: 1, open_with: [] },
    ],
  },
  mcp_demand_summary: { saves: 7, products: 3, dealers: 2, top_products: [{ name: 'Alexa chair', sku_code: 'GN-1', brand: 'GENERAL', is_active: true, availability: null, saves: 2, phone: '9847012345' }] },
};

const catalogueKey = token.createToken();
const ownerKey = token.createToken();
const managerKey = token.createToken();
const busyKey = token.createToken();
const live = new Map([[catalogueKey.hash, { id: 'k1', scope: 'catalogue_stock' }], [ownerKey.hash, { id: 'k2', scope: 'owner_briefing' }], [managerKey.hash, { id: 'k4', scope: 'manager_briefing' }], [busyKey.hash, { id: 'k3', scope: 'catalogue_stock' }]]);
const calls: { fn: string; args: Record<string, unknown> }[] = [];
let databaseDown = false;
let nothingFound: false | 'words' | 'all' = false;
const exchanges: Record<string, unknown>[] = [];
let codeIsGood = true;

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  assert.equal(url.host, 'check.supabase.test', `unexpected network call to ${url.host}`);
  if (url.pathname.startsWith('/storage/v1/object/sign/product-images') && (init?.method ?? 'GET') === 'POST') {
    const { paths } = JSON.parse(String(init?.body)) as { paths: string[] };
    return answer(paths.map((p) => ({ path: p, signedURL: `/object/sign/product-images/${p}?token=t`, error: null })));
  }
  if (url.pathname.startsWith('/storage/v1/object/sign/product-images')) {
    const photo = await sharp({ create: { width: 900, height: 1200, channels: 3, background: '#7a5230' } }).webp().toBuffer();
    return new Response(new Uint8Array(photo), { headers: { 'content-type': 'image/webp' } });
  }
  const fn = /^\/rest\/v1\/rpc\/(\w+)$/.exec(url.pathname)?.[1];
  if (fn === 'ai_oauth_exchange') {
    exchanges.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return answer(codeIsGood ? { scope: 'catalogue_stock' } : null);
  }
  assert.ok(fn && (MCP_FUNCTIONS as readonly string[]).includes(fn), `unexpected request ${url.pathname}`);
  const args = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
  calls.push({ fn, args });
  if (databaseDown) return answer({ code: 'XX000', message: 'down' }, 500);
  const key = live.get(String(args.p_token_hash));
  if (fn === 'mcp_verify_token') return answer(key ?? null);
  if (fn === 'mcp_touch_token' || fn === 'mcp_log_activity') return answer(null);
  if (!key) return answer({ code: '28000', message: 'This access key is not valid' }, 403);
  if (fn === 'mcp_catalogue_products') {
    const ids = args.p_ids as string[] | undefined;
    return answer(ids ? ids.filter((id) => id !== ID(9)).map((id) => product(Number(id[7]))) : args.p_code === 'GN-CAF-1' ? [product(1)] : []);
  }
  if (fn === 'mcp_catalogue_search' && (nothingFound === 'all' || (nothingFound === 'words' && (args.p_words as string[]).length > 0))) return answer({ total: 0, items: [] });
  return answer(DB[fn]);
};

type Rpc = { result?: Record<string, unknown> & { content?: { type: string; text?: string; data?: string; mimeType?: string }[]; isError?: boolean }; error?: { code: number; message: string; data?: unknown }; id?: unknown };
const URL_ = 'https://app.indfurn.test/api/mcp';
async function send(key: string | null, body: unknown, headers: Record<string, string> = {}, method: 'POST' | 'GET' | 'DELETE' | 'PUT' | 'PATCH' | 'OPTIONS' = 'POST') {
  const res = await route[method](
    new Request(URL_, {
      method,
      headers: { host: 'app.indfurn.test', 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers },
      ...(method === 'GET' || method === 'OPTIONS' ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    }),
  );
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, json: (text ? JSON.parse(text) : null) as Rpc };
}
const rpc = (method: string, params?: unknown, id: number | string = 1) => ({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
const call = (name: string, args: unknown = {}) => rpc('tools/call', { name, arguments: args });

async function main() {
  // 1. Keys
  const made = token.createToken();
  yes(/^indf_mcp_[0-9a-f]{64}$/.test(made.token), 'key format');
  eq(made.hash, createHash('sha256').update(made.token).digest('hex'), 'SHA-256 hash');
  eq(made.prefix, made.token.slice(0, 13), 'prefix = indf_mcp_ and four characters');
  yes(/^indf_mcp_[0-9a-f]{4}$/.test(made.prefix), 'prefix matches the database check');
  yes(token.createToken().token !== made.token, 'every key is new');
  const bearer = (value: string) => token.bearerToken(new Headers({ authorization: value }));
  eq(bearer(`Bearer ${made.token}`), made.token, 'bearer read');
  for (const bad of [made.token, `Basic ${made.token}`, 'Bearer ', 'Bearer indf_mcp_short', `Bearer ${made.token}0`, `Bearer ${made.token} x`, `Bearer ${made.token.toUpperCase()}`]) eq(bearer(bad), null, `refused: ${bad.slice(0, 20)}`);

  // 2. The door: 401 for everything without a good key, whatever the method, cookie or query string
  for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const) {
    const res = await send(null, rpc('ping'), {}, method);
    eq([res.status, res.headers.get('cache-control'), res.headers.get('x-robots-tag'), res.headers.get('location')], [401, 'private, no-store', 'noindex, nofollow', null], `no key: ${method}`);
    eq(res.headers.get('www-authenticate'), 'Bearer realm="indfurn-mcp", resource_metadata="https://app.indfurn.test/.well-known/oauth-protected-resource/api/mcp"', `no key: ${method} says where to sign in`);
    eq(res.json.error?.code, RPC.unauthorised, `no key: ${method} body`);
  }
  eq((await send(null, rpc('ping'), { cookie: `sb-check-auth-token=${ownerKey.token}` })).status, 401, 'a cookie is not a key');
  const inQuery = await route.POST(new Request(`${URL_}?token=${ownerKey.token}&access_token=${ownerKey.token}`, { method: 'POST', body: '{}' }));
  eq(inQuery.status, 401, 'a query string is not a key');
  eq(calls.length, 0, 'none of these reached the database');
  eq((await send(made.token, rpc('ping'))).status, 401, 'unknown key');
  eq((await send(catalogueKey.token, null, {}, 'GET')).status, 405, 'GET with a key');
  eq((await send(catalogueKey.token, '', {}, 'DELETE')).status, 405, 'DELETE with a key');
  eq((await send(catalogueKey.token, rpc('ping'), { origin: 'https://evil.example' })).status, 403, 'another site');
  eq((await send(catalogueKey.token, rpc('ping'), { origin: 'https://claude.ai' })).status, 200, 'claude.ai');
  eq((await send(catalogueKey.token, rpc('ping'), { origin: 'https://chatgpt.com' })).status, 200, 'chatgpt.com');
  eq((await send(catalogueKey.token, rpc('ping'), { origin: 'https://claude.ai.evil.example' })).status, 403, 'a look-alike of claude.ai');
  eq((await send(catalogueKey.token, rpc('ping'), { 'content-type': 'text/plain' })).status, 415, 'content type');
  eq((await send(catalogueKey.token, 'x'.repeat(100_001))).status, 413, 'body size');
  databaseDown = true;
  const quiet = console.error;
  console.error = () => {};
  eq((await send(catalogueKey.token, rpc('ping'))).status, 503, 'closed when keys cannot be checked');
  databaseDown = false;
  console.error = quiet;
  yes(calls.every((c) => /^[0-9a-f]{64}$/.test(String(c.args.p_token_hash)) && !JSON.stringify(c.args).includes('indf_mcp_')), 'only hashes travel to the database');

  // 3. Messages
  const shape = async (body: unknown) => {
    const r = await send(catalogueKey.token, body);
    return [r.status, r.json.error?.code];
  };
  eq(await shape('{not json'), [400, RPC.parse], 'parse error');
  eq(await shape([rpc('ping')]), [400, RPC.invalidRequest], 'no batches');
  eq(await shape({ id: 1, method: 'ping' }), [400, RPC.invalidRequest], 'jsonrpc missing');
  eq(await shape(rpc('nope')), [200, RPC.unknownMethod], 'unknown method');
  eq(await shape(call('delete_product')), [200, RPC.invalidParams], 'unknown tool');
  eq(await shape(rpc('prompts/get', { name: 'nope' })), [200, RPC.invalidParams], 'unknown prompt');
  const note = await send(catalogueKey.token, { jsonrpc: '2.0', method: 'notifications/initialized' });
  eq([note.status, note.text], [202, ''], 'notification');
  for (const version of LEGACY) eq((await send(catalogueKey.token, rpc('initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 'c', version: '1' } }))).json.result?.protocolVersion, version, `initialize ${version}`);
  eq((await send(catalogueKey.token, rpc('initialize', { protocolVersion: '1999-01-01' }))).json.result?.protocolVersion, LEGACY[0], 'initialize with an unknown version');
  eq((await send(catalogueKey.token, rpc('ping', undefined, 'abc'))).json, { jsonrpc: '2.0', id: 'abc', result: {} } as Rpc, 'ping');
  eq((await send(catalogueKey.token, rpc('tools/list'), { 'mcp-protocol-version': '1999-01-01' })).json.error?.code, RPC.unsupportedVersion, 'unknown version header');
  const prompt = await send(catalogueKey.token, rpc('prompts/get', { name: 'check_supplier_pdf' }));
  for (const w of [
    'list_catalogue_taxonomy', 'include_hidden set to true', 'get_product_visuals', 'angles_per_product 2', 'AA58', 'Table frame', 'Chinese', 'Total PDF items', 'High-confidence matches', 'Possible matches (need a quick human check)',
    'New, missing from INDFURN', 'Matched items currently out of stock', '| PDF Row / Supplier Code | PDF Colour & Qty | Match Probability | INDFURN Product Photo | INDFURN Name & Code | Brand | Matching Colour & Current Stock Status | Visual Notes |',
    '| Supplier Code | Generic Name | PDF Colour | PDF Qty | Visual Description |',
  ]) yes(JSON.stringify(prompt.json).includes(w), `supplier PDF prompt: ${w}`);
  const promptNames = async (key: string) => ((await send(key, rpc('prompts/list'))).json.result?.prompts as { name: string }[]).map((p) => p.name);
  eq(await promptNames(catalogueKey.token), ['check_supplier_pdf'], 'a catalogue key has one prompt');
  for (const k of [managerKey, ownerKey]) eq(await promptNames(k.token), ['check_supplier_pdf', 'market_business_overview'], 'a briefing key has both');
  eq(await shape(rpc('prompts/get', { name: 'market_business_overview' })), [200, RPC.invalidParams], 'the market prompt is not served to a catalogue key');
  const market = await send(managerKey.token, rpc('prompts/get', { name: 'market_business_overview' }));
  yes(['get_sales_briefing', 'get_dealer_demand_summary', 'get_catalogue_health', 'get_complaints_summary', 'Market & Showroom Performance Report'].every((w) => JSON.stringify(market.json).includes(w)), 'market prompt');

  // 3b. The 2026-07-28 form of the same calls
  const meta = { _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: 'c', version: '1' } } };
  const modern = (method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
    send(catalogueKey.token, rpc(method, { ...params, ...meta }), { 'mcp-protocol-version': MODERN, 'mcp-method': method, ...(params.name ? { 'mcp-name': String(params.name) } : {}), ...headers });
  const discover = await modern('server/discover');
  yes(discover.status === 200 && discover.json.result?.resultType === 'complete' && (discover.json.result?.supportedVersions as string[]).includes(MODERN) && discover.json.result?.cacheScope === 'private', 'server/discover');
  yes((await modern('tools/list')).json.result?.ttlMs, 'modern tools/list');
  eq((await modern('tools/call', { name: 'list_catalogue_taxonomy', arguments: {} })).json.result?.resultType, 'complete', 'modern tools/call');
  const code = async (r: ReturnType<typeof modern>) => [(await r).status, (await r).json.error?.code];
  eq(await code(modern('initialize')), [404, RPC.unknownMethod], 'initialize is gone in the modern form');
  eq(await code(modern('tools/list', {}, { 'mcp-method': 'ping' })), [400, RPC.headerMismatch], 'Mcp-Method mismatch');
  eq(await code(modern('tools/call', { name: 'get_product_visuals' }, { 'mcp-name': 'other' })), [400, RPC.headerMismatch], 'Mcp-Name mismatch');
  eq(await code(modern('tools/list', {}, { 'mcp-protocol-version': '2025-06-18' })), [400, RPC.headerMismatch], 'version mismatch');

  // 4. Scopes
  const CATALOGUE = ['list_catalogue_taxonomy', 'search_catalogue_for_match', 'get_product_visuals', 'get_product_stock_detail', 'get_catalogue_health'];
  const BRIEFING = ['get_sales_briefing', 'get_pending_summary', 'get_complaints_summary', 'get_dealer_demand_summary'];
  eq(tools.TOOLS.map((t) => [t.name, t.needs]), [...CATALOGUE.map((n) => [n, 'catalogue']), ...BRIEFING.map((n) => [n, 'briefing'])], 'the whole tool list');
  const listed = async (key: string) => ((await send(key, rpc('tools/list'))).json.result?.tools ?? []) as { name: string; annotations: Record<string, boolean>; inputSchema: { type: string } }[];
  eq((await listed(catalogueKey.token)).map((t) => t.name), CATALOGUE, 'catalogue key sees the catalogue tools');
  for (const k of [managerKey, ownerKey]) {
    const all = await listed(k.token);
    eq(all.map((t) => t.name), [...CATALOGUE, ...BRIEFING], 'a briefing key sees all');
    for (const t of all) eq([{ ...t.annotations, title: undefined }, t.inputSchema.type], [{ title: undefined, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, 'object'], `${t.name} is marked read-only`);
    yes(!all.some((t) => /(create|update|delete|approve|set|write|insert|remove|send)_/.test(t.name)), 'no tool that changes anything');
  }
  const OWN_CALLS = ['mcp_verify_token', 'mcp_touch_token', 'mcp_log_activity'];
  for (const name of BRIEFING) {
    const before = calls.length;
    const refused = await send(catalogueKey.token, call(name));
    await Promise.all(waiting);
    eq([refused.status, refused.json.error?.code, refused.json.result], [200, RPC.forbidden, undefined], `catalogue key refused: ${name}`);
    eq(calls.slice(before).filter((c) => !OWN_CALLS.includes(c.fn)), [], `${name} never reached the database`);
    const written = calls.slice(before).find((c) => c.fn === 'mcp_log_activity')?.args;
    eq([written?.p_tool, written?.p_outcome], [name, 'denied'], `${name} is written down as refused`);
  }
  eq(scopes.MCP_SCOPES.map((k) => [k, scopes.scopeAllows(k, 'catalogue'), scopes.scopeAllows(k, 'briefing')]), [['catalogue_stock', true, false], ['manager_briefing', true, true], ['owner_briefing', true, true]], 'scope rule');

  // 5. What comes out
  const FORBIDDEN = /mrp|dp_price|price|delta|gst|markup|cost|₹|\bRs\b|12,500|9847012345|98470 12345|32AABCH1234A1Z5|example\.com|Secret Maker|products\/secret|token_hash/i;
  const clean = async (key: string, name: string, args: unknown = {}) => {
    const res = await send(key, call(name, args));
    yes(res.json.result && !res.json.result.isError, `${name} answers`);
    const text = (res.json.result?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    // A photo link is sealed text: its letters mean nothing.
    assert.doesNotMatch(text.replace(/https:\/\/app\.indfurn\.test\/api\/ai\/photo\/[\w~]+\.jpg/g, '[link]'), FORBIDDEN, `${name} leaks`);
    yes(!/"(count|seen)"/.test(JSON.stringify(Object.keys(res.json.result ?? {}))), `${name}: the log's words stay here`);
    checks++;
    return { text, content: res.json.result?.content ?? [] };
  };
  const taxonomy = JSON.parse((await clean(catalogueKey.token, 'list_catalogue_taxonomy')).text);
  eq(taxonomy.availability, { 'Ready stock': 150, 'Limited stock': 0, 'Made to order': 0, 'Out of stock': 0, 'Not recorded': 3, Hidden: 4 }, 'availability counts');
  const search = JSON.parse((await clean(catalogueKey.token, 'search_catalogue_for_match', { query: 'Curved chairs with brass legs', brand: 'vesla', include_hidden: true, limit: 2 })).text);
  const sent = calls.filter((c) => c.fn === 'mcp_catalogue_search').at(-1)!.args;
  eq([sent.p_words, sent.p_code, sent.p_brand, sent.p_include_hidden], [['curved', 'chair', 'brass', 'leg'], null, 'WESTLA', true], 'search arguments');
  eq([search.total, search.next_offset, search.products[0].product_id, search.products[0].brand_name, search.products[1].is_active], [40, 2, ID(0), 'VESLA', false], 'search result');
  eq(search.products[0].colours.map((c: { availability: string }) => c.availability), ['Ready stock', 'Out of stock'], 'stock status per colour');
  eq(Object.keys(search.products[0]).sort(), ['availability', 'brand', 'brand_name', 'categories', 'colour_names', 'colours', 'has_photo', 'is_active', 'name', 'photo_count', 'product_id', 'sku_code', 'specs', 'visual_tags', 'words_matched'], 'fields of a product');
  eq([search.products[0].photo_count, search.products[0].colour_names[0]], [3, 'Black'], 'photos and colours to choose by');
  const browse = JSON.parse((await clean(catalogueKey.token, 'search_catalogue_for_match', { category: 'Table frame', limit: 30, offset: 30 })).text);
  const browsed = calls.filter((c) => c.fn === 'mcp_catalogue_search').at(-1)!.args;
  eq([browse.categories_searched, browsed.p_category, browsed.p_words, browsed.p_limit, browsed.p_offset], [['Centre Table', 'Dining Table', 'Side Table'], 'Centre Table\nDining Table\nSide Table', [], 30, 30], '"Table frame" browses every kind of table');
  nothingFound = 'words';
  const widened = JSON.parse((await clean(catalogueKey.token, 'search_catalogue_for_match', { query: 'zigzag', category: 'coffee table' })).text);
  eq([widened.total, typeof widened.note, widened.categories_searched], [40, 'string', ['Centre Table']], 'words that fit nothing show the category');
  nothingFound = 'all';
  const none = JSON.parse((await clean(catalogueKey.token, 'search_catalogue_for_match', { category: 'aquarium' })).text);
  eq([none.total, none.available_categories.length], [0, 4], 'nothing found: the categories to try');
  nothingFound = false;
  yes((await send(catalogueKey.token, call('search_catalogue_for_match', { limit: 31 }))).json.result?.isError, 'at most 30 a page');
  const TABLES = ['Centre Table', 'Dining Table', 'Side Table', 'Dining Chairs', 'Sofa', 'Bar Stool', 'Bed'];
  for (const [asked, names] of [['table', TABLES.slice(0, 3)], ['Table frames', TABLES.slice(0, 3)], ['coffee table', ['Centre Table']], ['茶几', ['Centre Table']], ['餐椅', ['Dining Chairs']], ['marble table', TABLES.slice(0, 3)], ['couch', ['Sofa']], ['Sofa', ['Sofa']], ['aquarium', []]] as [string, string[]][]) {
    eq(resolveCategories(asked, TABLES), names, `category for "${asked}"`);
  }
  eq(tools.codeOf('gn-caf 1'), 'GNCAF1', 'a code without its punctuation');
  eq(tools.codeOf('velvet sofa'), null, 'words are not a code');
  await clean(ownerKey.token, 'search_catalogue_for_match', { query: 'chair' });
  const health = JSON.parse((await clean(catalogueKey.token, 'get_catalogue_health')).text);
  eq([health.total.live, health.total.out_of_stock_percent, health.total.missing_specifications, health.most_out_of_stock.length, health.most_out_of_stock[0].out_of_stock_percent], [10, 20, 5, 1, 75], 'catalogue health, without one-product categories at the top');
  const detail = await clean(catalogueKey.token, 'get_product_stock_detail', { sku_code: 'GN-CAF-1', include_thumbnails: true });
  eq([JSON.parse(detail.content[0].text!).colours.length, detail.content.filter((c) => c.type === 'image').length], [3, 1], 'detail lists switched-off colours too, with the photos there are');
  for (const args of [{}, { sku_code: 'X-1', product_id: ID(1) }, { sku_code: 'NOPE-1' }, { sku_code: 'X-1', extra: 1 }]) yes((await send(catalogueKey.token, call('get_product_stock_detail', args))).json.result?.isError, `refused with words: ${JSON.stringify(args)}`);

  const visuals = await clean(catalogueKey.token, 'get_product_visuals', { product_ids: [ID(0), ID(1), ID(9)] });
  eq(visuals.content.map((c) => c.type), ['text', 'image', 'text', 'image', 'text'], 'a caption before each picture');
  yes(visuals.content[0].text!.startsWith('[1] Alexa chair') && visuals.content[0].text!.includes('· GN-CAF-0 · VESLA · Ready stock · Colours: Black, Teak'), 'caption');
  const jpeg = await sharp(Buffer.from(visuals.content[1].data!, 'base64')).metadata();
  eq([visuals.content[1].mimeType, jpeg.format, jpeg.width, jpeg.height], ['image/jpeg', 'jpeg', 256, 256], 'picture');
  const eight = Array.from({ length: 8 }, (_, i) => ID(i));
  eq((await send(catalogueKey.token, call('get_product_visuals', { product_ids: eight }))).json.result?.content?.filter((c) => c.type === 'image').length, 8, 'eight products');
  const nine = await send(catalogueKey.token, call('get_product_visuals', { product_ids: [...eight, ID(8)] }));
  yes(nine.json.result?.isError && nine.json.result.content?.[0].text?.includes('at most 8'), 'nine are refused');
  yes((await toThumbnail(await sharp({ create: { width: 1200, height: 1200, channels: 3, background: '#7a5230' } }).png().toBuffer())).length < 14_000, 'thumbnail weight');

  const pictures = (r: { json: Rpc }) => (r.json.result?.content ?? []).filter((c) => c.type === 'image').length;
  eq(pictures(await send(catalogueKey.token, call('get_product_visuals', { product_ids: eight.slice(0, 5), angles_per_product: 2 }))), 10, 'five products from two angles are ten pictures');
  const six = await send(catalogueKey.token, call('get_product_visuals', { product_ids: eight.slice(0, 6), angles_per_product: 2 }));
  yes(six.json.result?.isError && six.json.result.content?.[0].text?.includes('at most 5'), 'six from two angles are refused');
  yes(Math.max(tools.MAX_VISUALS, tools.MAX_TWO_ANGLES * 2) === 10, 'never more than ten pictures');

  // 5b. Photo links
  const links = visuals.content[0].text!.match(/https:\/\/app\.indfurn\.test\/api\/ai\/photo\/([\w~]+)\.jpg/);
  yes(links && !links[0].includes('secret') && !links[0].includes('products'), 'the link hides where the photo is kept');
  const open = (t: string, ip = '198.51.100.1') => photoRoute.GET(new Request(`https://app.indfurn.test/api/ai/photo/${t}`, { headers: { 'x-forwarded-for': ip } }), { params: Promise.resolve({ token: t }) });
  const shown = await open(`${links![1]}.jpg`);
  const picture = await sharp(Buffer.from(await shown.arrayBuffer())).metadata();
  eq([shown.status, shown.headers.get('content-type'), picture.width, picture.height, shown.headers.get('x-robots-tag')], [200, 'image/jpeg', 256, 256, 'noindex, nofollow'], 'a link opens a small photo');
  const flipped = links![1].slice(0, -2) + (links![1].at(-2) === 'A' ? 'B' : 'A') + links![1].slice(-1);
  for (const bad of [flipped, 'x', photoLink.sealPhoto('visiting-cards/a.webp'), photoLink.sealPhoto('products/../staff/a.webp'), photoLink.sealPhoto('products/a.webp', Date.now() - 3_700_000)]) eq((await open(`${bad}.jpg`)).status, 404, 'an altered, foreign or old link opens nothing');
  eq(photoLink.openPhoto(photoLink.sealPhoto('products/a.webp', Date.now() - 3_500_000)), 'products/a.webp', 'good for an hour');
  for (let i = 0; i < 200; i++) scrub.assertSafePayload(photoLink.photoUrl('https://app.indfurn.test', `products/${i}.webp`));

  // 6. Briefings
  const sales = JSON.parse((await clean(ownerKey.token, 'get_sales_briefing', { period: 'this_month' })).text);
  eq([sales.customers_attended.expo, sales.quotations, sales.top_quoted_products[0].pieces], [3, 5, 24], 'sales');
  for (const name of BRIEFING) await clean(managerKey.token, name);
  yes(!(await clean(managerKey.token, 'get_pending_summary')).text.includes('staff'), 'staff figures the database left out are not shown as zero');
  await clean(ownerKey.token, 'get_pending_summary');
  const complaints = JSON.parse((await clean(ownerKey.token, 'get_complaints_summary')).text);
  eq([complaints.by_stage, complaints.tickets[0].stage], [{ New: 1, Checking: 0, 'Awaiting approval': 0, Fixing: 1 }, 'Fixing'], 'complaint stages');
  eq(Object.keys(complaints.tickets[0]).sort(), ['age_days', 'firm', 'high_priority', 'open_with', 'product', 'stage', 'ticket_no'], 'fields of a ticket');
  await clean(ownerKey.token, 'get_dealer_demand_summary');
  eq(tools.periodRange('yesterday', '2026-12-01'), { from: '2026-11-30', to: '2026-11-30' }, 'yesterday');
  eq(tools.periodRange('this_week', '2026-12-24'), { from: '2026-12-21', to: '2026-12-24' }, 'this week starts on Monday');
  eq(tools.periodRange('this_month', '2026-12-24'), { from: '2026-12-01', to: '2026-12-24' }, 'this month');

  // 7. The last gate fails closed, and does not trip over ids, codes or sizes
  for (const bad of [{ mrp_price: 1 }, { dp_price: 1 }, { price_delta: 1 }, { gst_rate: 1 }, { markup_pct: 1 }, { note: '₹500' }, { note: 'Rs 500' }, { note: '500/-' }, { note: 'DP 2500' }, { note: '98470 12345' }, { note: '+919847012345' }, { specs: { care: 'MRP 500' } }]) {
    assert.throws(() => scrub.assertSafePayload(bad), Error, JSON.stringify(bad));
    checks++;
  }
  for (const good of ['W 45 x D 52 x H 80 cm', 'MOQ 6', ID(3), 'Rust fabric 2-seater', 'GN-9847012345', '2026-12-24']) eq([scrub.scrubText(good), scrub.assertSafePayload({ note: good }).note], [good, good], `left alone: ${good}`);
  yes(!FORBIDDEN.test(scrub.scrubText(LEAKS)), 'scrubText takes everything out');
  yes(!JSON.stringify(format.formatProduct(product(1) as never)).includes('products/'), 'a Storage path stays on the server');

  // 7b. The Activity log
  await Promise.all(waiting);
  const logged = calls.filter((c) => c.fn === 'mcp_log_activity').map((c) => c.args);
  yes(logged.length > 20 && logged.every((a) => /^[0-9a-f]{64}$/.test(String(a.p_token_hash)) && Object.hasOwn(activity.TOOL_WORDS, String(a.p_tool))), 'every line names a known tool');
  yes(logged.some((a) => a.p_tool === 'search_catalogue_for_match' && a.p_result_count === 40 && String(a.p_summary).includes('Curved chairs') && a.p_outcome === 'ok'), 'what was asked and how much was found');
  yes(logged.some((a) => a.p_outcome === 'error'), 'a failed question is written down');
  const before = calls.length;
  const nasty = `sofa ${made.token} Bearer ${made.token} ${made.hash} ${LEAKS}`;
  await send(catalogueKey.token, call('search_catalogue_for_match', { query: nasty.slice(0, 200) }));
  await Promise.all(waiting);
  const summary = String(calls.slice(before).find((c) => c.fn === 'mcp_log_activity')?.args.p_summary);
  yes(summary.includes('sofa') && !/indf_mcp_|[0-9a-f]{32}/i.test(summary) && !FORBIDDEN.test(summary), 'no key, amount or contact in the log');
  for (const bad of [nasty, made.token.toUpperCase(), `x${made.token}`, made.hash]) yes(!/indf_mcp_|[0-9a-f]{32}/i.test(log.safeSummary(bad)), 'safeSummary takes keys out');
  yes(log.safeSummary('sofa '.repeat(200)).length <= 240, 'and stays short');
  for (const t of tools.TOOLS) yes(activity.TOOL_WORDS[t.name], `${t.name} has plain words`);
  const quietBefore = calls.length;
  for (const m of ['ping', 'tools/list', 'prompts/list']) await send(catalogueKey.token, rpc(m));
  eq(calls.slice(quietBefore).filter((c) => c.fn === 'mcp_log_activity').length, 0, 'only tool calls are written down');

  // 7c. ChatGPT sign-in
  const origin = 'https://app.indfurn.test';
  const metadata = async (r: Response) => [r.status, await r.json()] as const;
  const ask = new Request(origin, { headers: { host: 'app.indfurn.test' } });
  eq(await metadata(resourceRoute.GET(ask)), [200, { resource: URL_, authorization_servers: [origin], scopes_supported: ['catalogue:read'], bearer_methods_supported: ['header'], resource_name: 'INDFURN catalogue' }], 'protected resource');
  const [, server] = await metadata(serverRoute.GET(ask));
  eq(
    [server.issuer, server.authorization_endpoint, server.token_endpoint, server.code_challenge_methods_supported, server.token_endpoint_auth_methods_supported, server.client_id_metadata_document_supported, server.authorization_response_iss_parameter_supported],
    [origin, `${origin}/account/ai-access/connect`, `${origin}/api/ai/oauth/token`, ['S256'], ['none'], true, true],
    'authorization server',
  );
  const STABLE = { client_id: 'https://chatgpt.com/oauth/client.json', redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect' };
  const OWN = { client_id: 'https://chatgpt.com/oauth/abc_1-2/client.json', redirect_uri: 'https://chatgpt.com/connector/oauth/abc_1-2' };
  const verifier = 'v'.repeat(43);
  const good = { response_type: 'code', ...STABLE, code_challenge: oauth.challengeOf(verifier), code_challenge_method: 'S256', resource: URL_, state: 'st&1' };
  // The example of RFC 7636, appendix B.
  eq(oauth.challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', 'PKCE S256');
  for (const pair of [STABLE, OWN]) yes(oauth.readAuthorizeRequest({ ...good, ...pair }, origin).ok, 'ChatGPT may ask');
  for (const pair of [
    { ...STABLE, redirect_uri: 'https://evil.example/' }, { ...STABLE, client_id: 'https://evil.example/client.json' }, { ...STABLE, redirect_uri: OWN.redirect_uri }, { ...OWN, redirect_uri: 'https://chatgpt.com/connector/oauth/other' },
    { ...STABLE, redirect_uri: 'https://chatgpt.com.evil.example/connector_platform_oauth_redirect' }, { ...STABLE, redirect_uri: `${STABLE.redirect_uri}?x=1` }, { ...OWN, client_id: 'https://chatgpt.com/oauth/../x/client.json' }, { client_id: undefined, redirect_uri: undefined },
  ]) eq(oauth.readAuthorizeRequest({ ...good, ...pair }, origin), { ok: false, back: null }, 'nobody is sent to an address that is not ChatGPT');
  for (const [change, error] of [[{ response_type: 'token' }, 'unsupported_response_type'], [{ code_challenge_method: 'plain' }, 'invalid_request'], [{ code_challenge: 'short' }, 'invalid_request'], [{ resource: 'https://other.example/api/mcp' }, 'invalid_target']] as const) {
    const r = oauth.readAuthorizeRequest({ ...good, ...change }, origin);
    const back = new URL(r.ok ? 'https://x' : r.back!);
    eq([back.host, back.searchParams.get('error'), back.searchParams.get('iss'), back.searchParams.get('state')], ['chatgpt.com', error, origin, 'st&1'], `refused: ${error}`);
  }
  const { code: once, hash: onceHash } = oauth.createCode();
  const back = new URL(oauth.answerUrl(STABLE.redirect_uri, origin, 'st&1', { code: once }));
  eq([back.searchParams.get('code'), back.searchParams.get('iss'), back.searchParams.get('state')], [once, origin, 'st&1'], 'the way back');
  const swap = async (change: Record<string, string | null> = {}, type = 'application/x-www-form-urlencoded', ip = '198.51.100.7') => {
    const form = new URLSearchParams();
    for (const [k, v] of Object.entries({ grant_type: 'authorization_code', ...STABLE, code: once, code_verifier: verifier, resource: URL_, ...change })) if (v !== null) form.set(k, v);
    const r = await tokenRoute.POST(new Request(`${origin}/api/ai/oauth/token`, { method: 'POST', headers: { host: 'app.indfurn.test', 'content-type': type, 'x-forwarded-for': ip }, body: form.toString() }));
    return { status: r.status, cache: r.headers.get('cache-control'), body: (await r.json()) as Record<string, string> };
  };
  const swapped = await swap();
  yes(swapped.status === 200 && swapped.cache === 'no-store' && swapped.body.token_type === 'Bearer' && token.isTokenShaped(swapped.body.access_token), 'a code becomes a key');
  eq([exchanges[0].p_code_hash, exchanges[0].p_code_challenge, exchanges[0].p_token_hash], [onceHash, good.code_challenge, token.hashToken(swapped.body.access_token)], 'only hashes reach the database');
  yes(!JSON.stringify(exchanges).includes(once) && !JSON.stringify(exchanges).includes(swapped.body.access_token) && !JSON.stringify(exchanges).includes(verifier), 'never the code, the key or the verifier');
  codeIsGood = false;
  eq([(await swap()).status, (await swap()).body.error], [400, 'invalid_grant'], 'a spent or foreign code');
  const asked = exchanges.length;
  for (const change of [{ grant_type: 'refresh_token' }, { client_id: 'https://evil.example/client.json' }, { redirect_uri: OWN.redirect_uri }, { code: 'x' }, { code_verifier: 'short' }, { resource: 'https://other.example' }, { code: null }] as Record<string, string | null>[]) yes((await swap(change)).status >= 400, `refused: ${JSON.stringify(change)}`);
  eq((await swap({}, 'application/json')).status, 400, 'a form only');
  eq(exchanges.length, asked, 'none of these reached the database');
  for (let i = 0; i < 60; i++) await swap({ code: 'x' }, undefined, '203.0.113.77');
  eq((await swap({}, undefined, '203.0.113.77')).status, 429, 'guessing is slowed down');

  // 7d. Who may ask for access, and for what
  const who = (role: string, department: string | null, stored: Record<string, boolean>) => access.requestableScopes({ role, permissions: effectivePermissions(role, department, stored) });
  const ALL = Object.fromEntries(['view_catalogue', 'view_mrp', 'view_dp', 'manage_customers', 'create_orders', 'manage_products', 'manage_team', 'manage_media', 'ops_dispatch', 'ops_receiving', 'ops_warehouse', 'ops_service', 'ops_accounts'].map((k) => [k, true]));
  eq(who('manager', 'Sales & Marketing', ALL), ['catalogue_stock', 'manager_briefing'], 'a sales manager');
  for (const department of ['Warehouse & Logistics', 'Production']) eq(who('manager', department, ALL), ['catalogue_stock'], `a ${department} manager never gets a briefing`);
  eq(who('ops_staff', 'Warehouse & Logistics', ALL), ['catalogue_stock'], 'the warehouse desk');
  for (const duty of ['ops_dispatch', 'ops_receiving', 'ops_service', 'ops_accounts']) eq(who('ops_staff', 'Warehouse & Logistics', { view_catalogue: true, [duty]: true }), [], `${duty} alone`);
  eq(who('ops_staff', 'Warehouse & Logistics', { view_catalogue: true }), [], 'a driver');
  for (const role of ['sales_staff', 'marketing_staff', 'warehouse_staff', 'accounts_staff', 'production_staff', 'dealer_owner', 'dealer_staff', 'super_admin']) eq(who(role, 'Sales & Marketing', ALL), [], `${role} has nothing to ask for`);
  eq(access.requestableScopes(null), [], 'nobody');
  yes(!keyInput.accessRequestSchema.safeParse({ scope: 'owner_briefing', note: 'please let me' }).success && !keyInput.grantAccessSchema.safeParse({ profileId: ID(1), scope: 'owner_briefing', note: '' }).success, 'the owner briefing cannot be asked for or given');
  yes(!keyInput.accessKeySchema.safeParse({ label: 'My key', scope: 'manager_briefing' }).success, "an owner's own key is not a manager's");

  // 8. A revoked key stops at the next request; a busy one is slowed down; wrong keys from one address are too
  live.delete(ownerKey.hash);
  eq((await send(ownerKey.token, rpc('ping'))).status, 401, 'revoked');
  for (let i = 0; i < KEY_LIMIT; i++) await send(busyKey.token, rpc('ping'));
  const slowed = await send(busyKey.token, rpc('ping'));
  await Promise.all(waiting);
  eq(calls.filter((c) => c.fn === 'mcp_log_activity' && c.args.p_token_hash === busyKey.hash).map((c) => [c.args.p_tool, c.args.p_outcome]), [[activity.RATE_LIMIT_EVENT, 'rate_limited']], 'too many requests is written down once');
  eq([slowed.status, slowed.json.error?.code, Number(slowed.headers.get('retry-after')) > 0], [429, RPC.rateLimited, true], `${KEY_LIMIT} a minute`);
  const from = { 'x-forwarded-for': '203.0.113.9' };
  for (let i = 0; i < 30; i++) await send(token.createToken().token, rpc('ping'), from);
  eq((await send(token.createToken().token, rpc('ping'), from)).status, 429, 'too many wrong keys');
  eq((await send(catalogueKey.token, rpc('ping'), from)).status, 200, 'a good key from the same address still works');
  await Promise.all(waiting);
  eq(calls.filter((c) => c.fn === 'mcp_touch_token' && c.args.p_token_hash === catalogueKey.hash).length, 1, '"last used" is written once, not on every request');

  // 9. Middleware: /api/mcp passes without a session, its neighbours and the owner page do not
  const through = async (p: string, headers: Record<string, string> = {}) => middleware(new NextRequest(`https://app.indfurn.test${p}`, { headers: { host: 'app.indfurn.test', ...headers } }));
  const mcp = await through('/api/mcp', { cookie: 'sb-check-auth-token=whatever' });
  eq([mcp.status, mcp.headers.get('x-middleware-next'), mcp.headers.get('location'), mcp.headers.get('set-cookie'), mcp.headers.get('cache-control')], [200, '1', null, null, 'private, no-store'], '/api/mcp reaches its route');
  for (const p of ['/api/mcp/x', '/api/mcpx', '/api/orders/items', '/api/ai', '/api/ai/oauth', '/api/ai/oauth/token/x', '/api/ai/photos']) eq((await through(p)).status, 401, `${p} stays closed`);
  for (const p of ['/api/ai/oauth/token', '/api/ai/photo/abc.jpg', '/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/api/mcp', '/.well-known/oauth-authorization-server']) {
    const r = await through(p);
    eq([r.status, r.headers.get('x-middleware-next'), r.headers.get('location')], [200, '1', null], `${p} needs no session`);
  }
  eq((await through('/.well-known/openid-configuration')).status, 404, 'an address we do not have is a plain 404');
  const connect = await through(`/account/ai-access/connect?${new URLSearchParams(good)}`);
  const door = new URL(connect.headers.get('location')!);
  eq([door.pathname, new URL(door.searchParams.get('next')!, origin).searchParams.get('code_challenge')], ['/login', good.code_challenge], 'ChatGPT asks a signed-out person to sign in, and comes back to the same question');
  const page = await through('/admin/ai-access');
  yes([307, 302].includes(page.status) && page.headers.get('location')?.includes('/login'), '/admin/ai-access sends a signed-out visitor to the door');
  yes(!page.headers.get('location')?.includes('/owner'), 'and never names the owner door');
  const permissions = Object.fromEntries(['view_catalogue', 'view_mrp', 'view_dp', 'manage_customers', 'create_orders', 'manage_products', 'manage_team', 'manage_media', 'ops_dispatch', 'ops_receiving', 'ops_warehouse', 'ops_service', 'ops_accounts'].map((k) => [k, true]));
  for (const role of ['super_admin', 'manager', 'sales_staff', 'marketing_staff', 'ops_staff', 'dealer_owner', 'dealer_staff']) {
    const person = { role, permissions, department: 'Management' } as never;
    eq(nav.canOpen(person, '/admin/ai-access'), role === 'super_admin', `${role} and /admin/ai-access`);
    eq(nav.canOpen(person, '/account/ai-access'), ['super_admin', 'manager', 'ops_staff'].includes(role), `${role} and /account/ai-access`);
    yes(!JSON.stringify([nav.workspaceGroups(person), nav.primaryNav(person)]).includes('ai-access'), `${role}: no menu names it`);
  }
  yes(!JSON.stringify(nav.ADMIN_HUB).includes('ai-access'), 'not in ADMIN_HUB');

  // 10. Only the owner's and the managers' own files name it
  const naming: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const file = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(file);
      else if (/\.(ts|tsx)$/.test(entry.name) && /ai-access|AI assistant access/.test(read(file))) naming.push(file);
    }
  };
  walk('src');
  const HOMES = ['src/app/(internal)/admin/ai-access/', 'src/app/(internal)/account/ai-access/', 'src/components/ai-access/', 'src/lib/mcp/'];
  const DOORS = ['src/app/(internal)/admin/page.tsx', 'src/app/(internal)/account/page.tsx', 'src/lib/nav.ts', 'src/middleware.ts'];
  eq(naming.filter((f) => !HOMES.some((h) => f.startsWith(h)) && !DOORS.includes(f)), [], 'no other screen names it');
  yes(/canRequestAiAccess\(profile\) \? \(\s*<SettingsGroup[^>]*>\s*<SettingsRow href="\/account\/ai-access"/.test(read('src/app/(internal)/account/page.tsx')), 'Settings shows the row only to someone who may ask');
  const mine = read('src/app/(internal)/account/ai-access/page.tsx') + read('src/app/(internal)/account/ai-access/my-access-view.tsx') + read('src/app/(internal)/account/ai-access/connect/page.tsx') + read('src/lib/mcp/my-access.ts');
  yes(!/mcp_access_tokens|ai_activity_logs|ai_access_requests|staff_profiles/.test(mine), "a manager's screens read their own access and no table");
  const own = read('src/app/(internal)/account/ai-access/actions.ts');
  eq([(own.match(/^export async function/gm) ?? []).length, (own.match(/await authorize(Requester)?\(.*\);\n  if \(!auth\.ok\) return auth;/g) ?? []).length], [3, 4], "every action of a manager's screen checks who is asking");
  yes(read('src/app/(internal)/admin/page.tsx').includes("'/admin/ai-access'"), 'the Admin hub links to it');
  const actions = read('src/app/(internal)/admin/ai-access/actions.ts');
  eq([(actions.match(/^export async function/gm) ?? []).length, (actions.match(/authorize\(\['super_admin'\]\)/g) ?? []).length], [4, 4], 'all four actions check for the owner');
  yes(read('src/app/(internal)/admin/ai-access/page.tsx').includes("requireRole(['super_admin'])"), 'the page checks for the owner');

  // 11. Setup steps carry the address and the key where each assistant reads them
  const guides = snippets.setupGuides('https://app.indfurn.test/', made.token);
  eq(guides.map((g) => g.id), ['claude', 'chatgpt', 'gemini'], 'assistants');
  yes(guides.every((g) => g.copy[0].text === URL_), 'the server address first');
  eq(guides.map((g) => g.copy.some((c) => c.text.includes(made.token))), [true, false, true], 'the key where one is needed, never for ChatGPT');
  yes(guides.every((g) => !/npx|json|terminal|header:/i.test([g.intro, ...g.steps, g.note].join(' '))), 'no technical words in the tabs');
  const technical = snippets.advancedSetups('https://app.indfurn.test/', made.token);
  eq(technical.map((g) => g.id), ['claude-code', 'claude-desktop', 'antigravity', 'gemini-cli'], 'desktop setups');
  for (const g of technical) {
    yes(g.copy.text.includes(URL_) && g.copy.text.includes(made.token), `${g.id}: address and key`);
    if (g.copy.text.startsWith('{')) yes(JSON.parse(g.copy.text).mcpServers['indfurn-catalogue'], `${g.id} is valid JSON`);
  }
  yes(!JSON.stringify([snippets.setupGuides('https://app.indfurn.test', null), snippets.advancedSetups('https://app.indfurn.test', null)]).includes('indf_mcp_'), 'no key in the general guide');

  // 12. The migrations: the last version of each function is the one that counts
  const between = (file: string, n: string) => {
    const sql = read(file);
    return sql.slice(sql.indexOf(`-- >>> ${n}:schema`), sql.indexOf(`-- <<< ${n}:access`));
  };
  const v1 = between('supabase/migrations/066_mcp_read_only_tokens.sql', '066');
  const v2 = between('supabase/migrations/067_ai_access_requests_and_audit.sql', '067');
  const body = v1 + v2;
  const latest = new Map([...body.matchAll(/create or replace function (public|app)\.(\w+)\([\s\S]*?\n(?:\$\$|end \$\$);/g)].map((m) => [`${m[1]}.${m[2]}`, m[0]]));
  eq([...latest.keys()].filter((k) => k.startsWith('public.mcp_')).map((k) => k.slice(7)).sort(), [...MCP_FUNCTIONS].sort(), 'the app and the migrations know the same functions');
  for (const [name, text] of latest) {
    yes(/set search_path = ''/.test(text), `${name} pins its search path`);
    if (!/\.mcp_/.test(name)) continue;
    assert.doesNotMatch(text, /mrp_price|dp_price|price_delta|gst_rate|approved_cost|estimated_cost|grand_total|line_total|\.phone|mobile|gstin|\.address/, `${name} reads a price or a contact`);
    if (!['public.mcp_touch_token', 'public.mcp_log_activity', 'app.mcp_token_revoked'].includes(name)) assert.doesNotMatch(text, /\b(insert into|update public|delete from|volatile|truncate)\b/i, `${name} writes`);
    checks++;
  }
  for (const name of OWNER_FUNCTIONS) yes(/app\.mcp_require\(p_token_hash, true\)/.test(latest.get(`public.${name}`)!), `${name} asks for a briefing scope in the database`);
  yes(/app\.mcp_require\(p_token_hash/.test(latest.get('public.mcp_catalogue_health')!), 'health asks for a key');
  for (const fn of [...MCP_FUNCTIONS, 'ai_oauth_exchange']) yes(new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon, authenticated;`).test(body), `${fn} is closed to people`);
  for (const table of ['ai_access_requests', 'ai_activity_logs', 'ai_oauth_codes']) yes(v2.includes(`alter table public.${table} enable row level security;`), `${table} has row security`);
  yes(!/for delete|grant delete|grant all/i.test(body), 'no delete');
  yes(!/grant select \([^)]*token_hash/.test(body), 'the hash cannot be read back');
  for (const file of ['supabase/cloud_setup/02_schema.sql', 'supabase/cloud_setup/03_policies_rpcs_buckets_seed.sql']) yes(read(file).includes('ai_access_requests'), `${file} is up to date`);

  console.log(`check-mcp: ${checks} checks passed`);
}
const OWNER_FUNCTIONS = ['mcp_sales_briefing', 'mcp_pending_summary', 'mcp_complaints_summary', 'mcp_demand_summary'];

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
