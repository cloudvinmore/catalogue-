// Checks for the smaller photo copies (src/lib/image-presets.ts, signed-url-cache.ts): npx tsx scripts/check-image-presets.ts
// No database and no network: the Storage bucket is a stand-in that counts what it is asked for.
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://check.supabase.test';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-check';
delete process.env.SUPABASE_IMAGE_TRANSFORMS;
delete process.env.SMALL_PRODUCT_PHOTOS;

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage = AsyncLocalStorage; // Next sets this for its own storages
const load = createRequire(__filename);
load.cache[load.resolve('server-only')] = { exports: {} } as NodeJS.Module;
/** The Data Cache needs a running Next server: note the key each link is kept under and read straight through. */
const dataKeys: string[] = [];
(load('next/cache') as { unstable_cache: unknown }).unstable_cache = (read: unknown, key: string[]) => {
  dataKeys.push(key.slice(0, 3).join('|')); // without the time window
  return read;
};

const presets = load('../src/lib/image-presets') as typeof import('../src/lib/image-presets');
const { cachedSignedUrls, forgetSignedUrls } = load('../src/lib/signed-url-cache') as typeof import('../src/lib/signed-url-cache');
const { bannerSizes } = load('../src/lib/banner-sizes') as typeof import('../src/lib/banner-sizes');

// The middle of a window: near its end the next window's links are signed as well (scripts/check-speed-b.ts covers that).
const WINDOW_MS = 9 * 60 * 60 * 1000;
const midWindow = (Math.floor(Date.now() / WINDOW_MS) + 0.5) * WINDOW_MS;
Date.now = () => midWindow;

let checks = 0;
const eq = (actual: unknown, expected: unknown, what: string) => {
  assert.deepEqual(actual, expected, what);
  checks++;
};
const yes = (value: unknown, what: string) => {
  assert.ok(value, what);
  checks++;
};

type Asked = { path: string; transform: unknown };
function bucket(broken: string[] = []) {
  const full: string[] = [];
  const resized: Asked[] = [];
  return {
    full,
    resized,
    createSignedUrls: async (paths: string[]) => {
      full.push(...paths);
      return { data: paths.map((p) => ({ path: p, signedUrl: `https://check.supabase.test/storage/v1/object/sign/${p}?token=full` })), error: null };
    },
    createSignedUrl: async (p: string, _s: number, { transform }: { transform: { width: number } }) => {
      resized.push({ path: p, transform });
      if (broken.includes(p)) return { data: null, error: { message: 'refused' } };
      return { data: { signedUrl: `https://check.supabase.test/storage/v1/render/image/sign/${p}?token=w${transform.width}` }, error: null };
    },
  };
}
const names = Object.keys(presets.IMAGE_PRESETS) as (keyof typeof presets.IMAGE_PRESETS)[];

async function main() {
  // ---- The rules ---------------------------------------------------------------------------------------------------------
  eq(presets.imageTransformsOn({}), false, 'off when nothing is set');
  eq(presets.imageTransformsOn({ SUPABASE_IMAGE_TRANSFORMS: '1' }), false, 'only "true" switches it on');
  eq(presets.imageTransformsOn({ SUPABASE_IMAGE_TRANSFORMS: 'true' }), true, 'the new name');
  eq(presets.imageTransformsOn({ SMALL_PRODUCT_PHOTOS: 'true' }), true, 'the older name still works');
  const on = { SUPABASE_IMAGE_TRANSFORMS: 'true' };
  for (const name of names) {
    const t = presets.IMAGE_PRESETS[name];
    eq(t.resize, 'contain', `${name} never crops`);
    yes(!('height' in t), `${name} gives no height`);
    eq(presets.activePreset('product-images', name, {}), null, `${name} is ignored while off`);
    eq(presets.activePreset('product-images', name, on), name, `${name} is used while on`);
    for (const other of ['hero-videos', 'product-files', 'staff-avatars', 'complaint-media', 'visiting-cards']) {
      eq(presets.activePreset(other, name, on), null, `${name} is never used on ${other}`);
    }
    yes(presets.presetKey(name).includes(String(t.width)) && presets.presetKey(name).includes(String(t.quality)), `${name}'s key names its size`);
  }
  for (const unknown of ['huge', 'toString', '__proto__', '']) eq(presets.activePreset('product-images', unknown, on), null, `"${unknown}" falls back to the original`);
  const keys = presets.allPresetKeys();
  eq(keys.length, names.length + 1, 'a key for the original and for each size');
  eq(new Set(keys).size, keys.length, 'no two sizes share a key');
  eq(presets.bannerPresets({ w: 1350 }), ['banner-phone'], 'a 1350px banner is not asked for at 1600');
  eq(presets.bannerPresets({ w: 1600 }), ['banner-phone'], 'nor a 1600px one');
  eq(presets.bannerPresets({ w: 2400 }), ['banner-phone', 'banner-wide'], 'a 2400px banner has both');
  eq(presets.bannerPresets({ w: 900 }), [], 'a small banner stays as it is');
  eq(presets.bannerPresets({ w: 1920, kind: 'video' }), ['banner-phone'], 'a poster is never asked for wider than it may be');

  // ---- Off: exactly the ordinary link --------------------------------------------------------------------------------------
  const a = bucket();
  const plain = await cachedSignedUrls('product-images', ['products/off.webp'], a);
  for (const name of names) eq(await cachedSignedUrls('product-images', ['products/off.webp'], a, { preset: name }), plain, `off: ${name} is the ordinary link`);
  eq([a.full, a.resized], [['products/off.webp'], []], 'off: signed once, never resized');
  eq(await bannerSizes([{ path: 'banners/a.webp', w: 2400 }], async () => assert.fail('off: nothing may be signed')), [{}], 'off: no smaller banners');

  // ---- On: sizes never mix -------------------------------------------------------------------------------------------------
  process.env.SUPABASE_IMAGE_TRANSFORMS = 'true';
  dataKeys.length = 0;
  const b = bucket();
  const P = 'products/on.webp';
  const links = [(await cachedSignedUrls('product-images', [P], b))[P]];
  for (const name of names) links.push((await cachedSignedUrls('product-images', [P], b, { preset: name }))[P]);
  eq(new Set(links).size, names.length + 1, 'every size has a link of its own');
  yes(links[0].includes('/object/sign/'), 'no preset = the original, also after a small one exists');
  eq(new Set(dataKeys).size, names.length + 1, 'and an entry of its own in the shared cache');
  eq(b.resized.map((r) => r.transform), names.map((n) => presets.IMAGE_PRESETS[n]), 'each asks for its own size');
  const asked = [b.full.length, b.resized.length];
  eq((await cachedSignedUrls('product-images', [P], b))[P], links[0], 'the original is kept');
  for (const [i, name] of names.entries()) eq((await cachedSignedUrls('product-images', [P], b, { preset: name }))[P], links[i + 1], `${name} is kept`);
  eq([b.full.length, b.resized.length], asked, 'kept links are not signed again');

  forgetSignedUrls('product-images', [P]);
  await cachedSignedUrls('product-images', [P], b);
  for (const name of names) await cachedSignedUrls('product-images', [P], b, { preset: name });
  eq([b.full.length, b.resized.length], asked.map((n) => n * 2), 'forgetting a photo forgets every size');

  const video = bucket();
  await cachedSignedUrls('hero-videos', ['banners/v.mp4'], video, { preset: 'banner-wide' });
  eq([video.full.length, video.resized.length], [1, 0], 'a video is never resized');

  const errors = console.error;
  console.error = () => undefined; // the refusal below is logged on purpose
  const c = bucket(['products/bad.webp']);
  const mixed = await cachedSignedUrls('product-images', ['products/bad.webp', 'products/good.webp'], c, { preset: 'thumb' });
  console.error = errors;
  yes(mixed['products/bad.webp'].includes('/object/sign/'), 'a size that cannot be signed falls back to the original');
  yes(mixed['products/good.webp'].includes('/render/image/'), 'the others keep their small copy');

  const d = bucket();
  const sign = (paths: string[], preset: (typeof names)[number]) => cachedSignedUrls('product-images', paths, d, { preset });
  const sized = await bannerSizes(
    [
      { path: 'banners/wide.webp', w: 2400 },
      { path: 'banners/clip.mp4', kind: 'video', posterPath: 'banners/clip.webp', w: 1920 },
      { path: 'banners/tiny.webp', w: 800 },
      { path: 'banners/lost.mp4', kind: 'video', w: 1920 },
    ],
    sign,
  );
  eq(sized.map((s) => Object.keys(s)), [['phoneUrl', 'wideUrl'], ['phoneUrl'], [], []], 'each slide gets the copies it is worth, in order');
  yes(d.resized.every((r) => !r.path.endsWith('.mp4')), 'a clip itself is never sent to the resizer');

  // ---- Recovery and the screens that must keep the original ------------------------------------------------------------------
  const root = path.join(__dirname, '..');
  const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
  const pattern = /const SIGNED_PRODUCT_PHOTO = \/(.+)\/;/.exec(read('src/components/photo-link-recovery.tsx'));
  yes(pattern && new RegExp(pattern[1]).test('https://x.supabase.co/storage/v1/render/image/sign/product-images/products/a.webp?token=t'), 'an expired small link is recovered too');
  for (const file of ['src/app/api/docs/[id]/pdf/route.ts', 'src/app/api/docs/lookbook-pdf/route.ts', 'src/app/api/dealer/lookbook-pdf/route.ts', 'src/lib/lookbook.ts', 'src/lib/kiosk.ts']) {
    yes(!/signThumbPaths|signDealerThumbs|thumbs: true|preset:/.test(read(file)), `${file} asks for originals`);
  }
  const between = (file: string, from: string, to: string) => {
    const text = read(file);
    const at = text.indexOf(from);
    assert.ok(at >= 0, `${from} is in ${file}`);
    const end = text.indexOf(to, at + from.length);
    return text.slice(at, end < 0 ? undefined : end);
  };
  yes(!/signThumbPaths|preset:/.test(between('src/lib/catalogue.ts', 'export async function getProductDetail', '\nexport ')), 'the staff product page keeps originals');
  yes(!/signDealerThumbs|preset:/.test(between('src/lib/dealer/catalogue.ts', 'export async function getDealerProduct', '\nexport ')), 'the dealer product page keeps originals');

  const originals = (file: string, from: string, what: string) => yes(!/signThumbPaths|signDealerThumbs|preset:|thumbs: true/.test(between(file, from, '\nexport ')), what);
  originals('src/lib/catalogue.ts', 'export async function getCompareProducts', 'compare keeps originals');
  originals('src/lib/dealer/catalogue.ts', 'export async function dealerLinePhotos', 'photos a dealer shares are originals');
  originals('src/lib/dealer/catalogue.ts', 'export async function loadDealerLookbookProducts', 'the dealer lookbook keeps originals');

  // One reader feeds both the quotation page and its PDF: small copies only when the page asks for them.
  const loadOrder = between('src/lib/orders.ts', 'export async function loadOrder', '\nexport ');
  yes(/\{ thumbs = false \}/.test(loadOrder) && /\(thumbs \? signThumbPaths : signImagePaths\)/.test(loadOrder), 'loadOrder gives originals unless asked');
  yes(read('src/app/(internal)/orders/[id]/page.tsx').includes('loadOrder(id, { thumbs: true })'), 'the quotation page asks for small copies');
  yes(/await loadOrder\(id\);/.test(read('src/app/api/docs/[id]/pdf/route.ts')), 'the quotation PDF does not');

  console.log(`ok: ${checks} checks`);
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
