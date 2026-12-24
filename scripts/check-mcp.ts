// Checks for /api/mcp (066): npx tsx scripts/check-mcp.ts. No database and no network: `fetch` is answered here, and anything it does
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
    { color_name: 'Black', variant_sku: `GN-CAF-${n}-BLK`, is_active: true, is_main: true, out: false, photo: `products/secret/${n}.webp` },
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
    live: 198, hidden: 4, brands: [{ name: 'WESTLA', live: 100, hidden: 1 }], categories: [{ name: `Chairs ${LEAKS}`, live: 90, hidden: 2 }],
    colours: [{ name: 'Black', products: 50 }], availability: [{ name: 'Ready stock', products: 150 }, { name: null, products: 3 }],
  },
  mcp_catalogue_search: { total: 40, items: [product(0), product(1, { is_active: false })] },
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
const busyKey = token.createToken();
const live = new Map([[catalogueKey.hash, { id: 'k1', scope: 'catalogue_stock' }], [ownerKey.hash, { id: 'k2', scope: 'owner_briefing' }], [busyKey.hash, { id: 'k3', scope: 'catalogue_stock' }]]);
const calls: { fn: string; args: Record<string, unknown> }[] = [];
let databaseDown = false;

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
  assert.ok(fn && (MCP_FUNCTIONS as readonly string[]).includes(fn), `unexpected request ${url.pathname}`);
  const args = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
  calls.push({ fn, args });
  if (databaseDown) return answer({ code: 'XX000', message: 'down' }, 500);
  const key = live.get(String(args.p_token_hash));
  if (fn === 'mcp_verify_token') return answer(key ?? null);
  if (fn === 'mcp_touch_token') return answer(null);
  if (!key) return answer({ code: '28000', message: 'This access key is not valid' }, 403);
  if (fn === 'mcp_catalogue_products') {
    const ids = args.p_ids as string[] | undefined;
    return answer(ids ? ids.filter((id) => id !== ID(9)).map((id) => product(Number(id[7]))) : args.p_code === 'GN-CAF-1' ? [product(1)] : []);
  }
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
    yes(res.headers.get('www-authenticate')?.startsWith('Bearer'), `no key: ${method} names the scheme`);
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
  yes(['list_catalogue_taxonomy', 'search_catalogue_for_match', 'include_hidden', 'get_product_visuals', '| PDF Item # | Visual Match Status |', 'Likely Match', 'New Product'].every((w) => prompt.text.includes(w)), 'supplier PDF prompt');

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
  const CATALOGUE = ['list_catalogue_taxonomy', 'search_catalogue_for_match', 'get_product_visuals', 'get_product_stock_detail'];
  const OWNER = ['get_sales_briefing', 'get_pending_summary', 'get_complaints_summary', 'get_dealer_demand_summary'];
  eq(tools.TOOLS.map((t) => [t.name, t.scope]), [...CATALOGUE.map((n) => [n, 'catalogue_stock']), ...OWNER.map((n) => [n, 'owner_briefing'])], 'the whole tool list');
  const listed = async (key: string) => ((await send(key, rpc('tools/list'))).json.result?.tools ?? []) as { name: string; annotations: Record<string, boolean>; inputSchema: { type: string } }[];
  eq((await listed(catalogueKey.token)).map((t) => t.name), CATALOGUE, 'catalogue key sees the catalogue tools');
  const all = await listed(ownerKey.token);
  eq(all.map((t) => t.name), [...CATALOGUE, ...OWNER], 'owner key sees all');
  yes(all.every((t) => t.annotations.readOnlyHint && !t.annotations.destructiveHint && t.inputSchema.type === 'object'), 'every tool is marked read-only');
  yes(!all.some((t) => /(create|update|delete|approve|set|write|insert|remove|send)_/.test(t.name)), 'no tool that changes anything');
  for (const name of OWNER) {
    const before = calls.length;
    const refused = await send(catalogueKey.token, call(name));
    eq([refused.status, refused.json.error?.code, refused.json.result], [200, RPC.forbidden, undefined], `catalogue key refused: ${name}`);
    eq(calls.slice(before).filter((c) => !['mcp_verify_token', 'mcp_touch_token'].includes(c.fn)), [], `${name} never reached the database`);
  }
  eq([scopes.scopeAllows('catalogue_stock', 'owner_briefing'), scopes.scopeAllows('owner_briefing', 'catalogue_stock')], [false, true], 'scope rule');

  // 5. What comes out
  const FORBIDDEN = /mrp|dp_price|price|delta|gst|markup|cost|₹|\bRs\b|12,500|9847012345|98470 12345|32AABCH1234A1Z5|example\.com|Secret Maker|products\/secret|token_hash/i;
  const clean = async (key: string, name: string, args: unknown = {}) => {
    const res = await send(key, call(name, args));
    yes(res.json.result && !res.json.result.isError, `${name} answers`);
    const text = (res.json.result?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    assert.doesNotMatch(text, FORBIDDEN, `${name} leaks`);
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
  eq(Object.keys(search.products[0]).sort(), ['availability', 'brand', 'brand_name', 'categories', 'colours', 'has_photo', 'is_active', 'name', 'product_id', 'sku_code', 'specs', 'visual_tags', 'words_matched'], 'fields of a product');
  eq(tools.codeOf('gn-caf 1'), 'GNCAF1', 'a code without its punctuation');
  eq(tools.codeOf('velvet sofa'), null, 'words are not a code');
  await clean(ownerKey.token, 'search_catalogue_for_match', { query: 'chair' });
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

  // 6. Owner briefings
  const sales = JSON.parse((await clean(ownerKey.token, 'get_sales_briefing', { period: 'this_month' })).text);
  eq([sales.customers_attended.expo, sales.quotations, sales.top_quoted_products[0].pieces], [3, 5, 24], 'sales');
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

  // 8. A revoked key stops at the next request; a busy one is slowed down; wrong keys from one address are too
  live.delete(ownerKey.hash);
  eq((await send(ownerKey.token, rpc('ping'))).status, 401, 'revoked');
  for (let i = 0; i < KEY_LIMIT; i++) await send(busyKey.token, rpc('ping'));
  const slowed = await send(busyKey.token, rpc('ping'));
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
  for (const p of ['/api/mcp/x', '/api/mcpx', '/api/orders/items']) eq((await through(p)).status, 401, `${p} stays closed`);
  const page = await through('/admin/ai-access');
  yes([307, 302].includes(page.status) && page.headers.get('location')?.includes('/login'), '/admin/ai-access sends a signed-out visitor to the door');
  yes(!page.headers.get('location')?.includes('/owner'), 'and never names the owner door');
  const permissions = Object.fromEntries(['view_catalogue', 'view_mrp', 'view_dp', 'manage_customers', 'create_orders', 'manage_products', 'manage_team', 'manage_media', 'ops_dispatch', 'ops_receiving', 'ops_warehouse', 'ops_service', 'ops_accounts'].map((k) => [k, true]));
  for (const role of ['super_admin', 'manager', 'sales_staff', 'marketing_staff', 'ops_staff', 'dealer_owner', 'dealer_staff']) {
    const person = { role, permissions, department: 'Management' } as never;
    eq(nav.canOpen(person, '/admin/ai-access'), role === 'super_admin', `${role} and /admin/ai-access`);
    yes(!JSON.stringify([nav.workspaceGroups(person), nav.primaryNav(person)]).includes('ai-access'), `${role}: no menu names it`);
  }
  yes(!JSON.stringify(nav.ADMIN_HUB).includes('ai-access'), 'not in ADMIN_HUB');

  // 10. The page is named by the owner's own files only
  const naming: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const file = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(file);
      else if (/\.(ts|tsx)$/.test(entry.name) && /ai-access|AI assistant access/.test(read(file))) naming.push(file);
    }
  };
  walk('src');
  yes(naming.every((f) => f.startsWith('src/app/(internal)/admin/ai-access/') || f === 'src/app/(internal)/admin/page.tsx'), `only the owner's screens name it: ${naming.join(', ')}`);
  yes(read('src/app/(internal)/admin/page.tsx').includes('href="/admin/ai-access"'), 'the Admin hub links to it');
  const actions = read('src/app/(internal)/admin/ai-access/actions.ts');
  eq([(actions.match(/^export async function/gm) ?? []).length, (actions.match(/authorize\(\['super_admin'\]\)/g) ?? []).length], [2, 2], 'both actions check for the owner');
  yes(read('src/app/(internal)/admin/ai-access/page.tsx').includes("requireRole(['super_admin'])"), 'the page checks for the owner');

  // 11. Setup steps carry the address and the key where each assistant reads them
  const guides = snippets.setupGuides('https://app.indfurn.test/', made.token);
  eq(guides.map((g) => g.id), ['claude', 'claude-code', 'claude-desktop', 'antigravity', 'gemini'], 'assistants');
  yes(guides.every((g) => g.copy.some((c) => c.text.includes(URL_)) && g.copy.some((c) => c.text.includes(made.token))), 'address and key');
  for (const g of guides) for (const c of g.copy) if (c.text.startsWith('{')) yes(JSON.parse(c.text).mcpServers['indfurn-catalogue'], `${g.id} is valid JSON`);
  yes(!JSON.stringify(snippets.setupGuides('https://app.indfurn.test', null)).includes('indf_mcp_'), 'no key in the general guide');

  // 12. The migration
  const sql = read('supabase/migrations/066_mcp_read_only_tokens.sql');
  const body = sql.slice(sql.indexOf('-- >>> 066:schema'), sql.indexOf('-- <<< 066:access'));
  const functions = [...body.matchAll(/create or replace function (public|app)\.(mcp_\w+)\([\s\S]*?\n(?:\$\$|end \$\$);/g)];
  eq(functions.filter((f) => f[1] === 'public').map((f) => f[2]).sort(), [...MCP_FUNCTIONS].sort(), 'the app and the migration know the same functions');
  for (const [text, , name] of functions) {
    assert.doesNotMatch(text, /mrp_price|dp_price|price_delta|gst_rate|approved_cost|estimated_cost|grand_total|line_total|\.phone|mobile|gstin|\.address/, `${name} reads a price or a contact`);
    if (name !== 'mcp_touch_token') assert.doesNotMatch(text, /\b(insert into|update public|delete from|volatile|truncate)\b/i, `${name} writes`);
    yes(/set search_path = ''/.test(text), `${name} pins its search path`);
  }
  for (const name of OWNER_FUNCTIONS) yes(new RegExp(`function public\\.${name}\\([\\s\\S]{0,400}?app\\.mcp_require\\(p_token_hash, true\\)`).test(body), `${name} asks for the owner scope in the database`);
  for (const fn of MCP_FUNCTIONS) yes(new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon, authenticated;`).test(body), `${fn} is closed to people`);
  yes(!/for delete|grant delete|grant all/i.test(body), 'no delete');
  yes(!/grant select \([^)]*token_hash/.test(body), 'the hash cannot be read back');

  console.log(`check-mcp: ${checks} checks passed`);
}
const OWNER_FUNCTIONS = ['mcp_sales_briefing', 'mcp_pending_summary', 'mcp_complaints_summary', 'mcp_demand_summary'];

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
