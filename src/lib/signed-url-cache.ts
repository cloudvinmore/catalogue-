import 'server-only';
import { unstable_cache } from 'next/cache';
import { after } from 'next/server';
import { workUnitAsyncStorage } from 'next/dist/server/app-render/work-unit-async-storage.external';
import { activePreset, allPresetKeys, IMAGE_PRESETS, presetKey, type ImagePreset, type ImageTransform } from '@/lib/image-presets';
import { viaLocalProxy } from '@/lib/supabase/local-proxy';

/*
 * One signed link per file, shared by every server instance (Next.js Data Cache) and every screen, staff and dealer alike.
 * A browser caches a picture by its whole URL, `?token=` included: a new token means a new download from Supabase.
 *
 * signS   = how long a link works.
 * windowS = how long everyone is handed that same link. The window is part of the cache key, so an entry from an earlier window
 *           is never served: a link handed out has at least signS - windowS left.
 *
 * Near the end of a window (the last sixth: 1.5 h of 9, 30 min of 3) a screen still gets this window's link at once, and the next
 * window's is signed after the response has gone. So on a day the app is in use nobody waits for the changeover. A link signed
 * early gets that much longer, so it too has at least signS - windowS left at the end of its own window.
 *
 * The buckets listed here are the only ones whose links may be shared. All are private, their file names are new on every
 * upload, and callers pass only paths they have ALREADY authorised for this request (read through the person's own session, or
 * checked against the dealer views). Visiting cards and other private documents are signed per request (signPrivatePaths).
 */
const HOUR = 60 * 60;
const SIGN_POLICY = {
  'product-images': { signS: 12 * HOUR, windowS: 9 * HOUR },
  'hero-videos': { signS: 12 * HOUR, windowS: 9 * HOUR },
  'product-files': { signS: 12 * HOUR, windowS: 9 * HOUR },
  'staff-avatars': { signS: 4 * HOUR, windowS: 3 * HOUR },
  'complaint-media': { signS: 4 * HOUR, windowS: 3 * HOUR },
} as const;

export type MediaBucket = keyof typeof SIGN_POLICY;

/** One catalogue screen. */
const RESIZED_AT_ONCE = 24;
/** How long before a window ends its successor's links are signed. */
const leadS = (windowS: number) => windowS / 6;
/** A link that could not be signed early is not tried again for this long. */
const RENEW_RETRY_MS = 5 * 60 * 1000;

type OneSigned = { data: { signedUrl: string } | null; error: { message: string } | null };
type Bucket = {
  createSignedUrls(paths: string[], expiresIn: number): Promise<{ data: { path: string | null; signedUrl: string | null }[] | null; error: { message: string } | null }>;
  createSignedUrl(path: string, expiresIn: number, options: { transform: ImageTransform }): Promise<OneSigned>;
};

/** Links for these paths. Throws when the call fails. */
type SignMany = (paths: string[], expiresIn: number) => Promise<{ path: string | null; signedUrl: string | null }[]>;

/** Misses found within this window are signed with one Storage call. */
const BATCH_MS = 15;
const MAX_ENTRIES = 10_000; // the catalogue alone is several hundred photos, for up to two windows
const memory = new Map<string, string>(); // this instance's copy, oldest first
/** The window is in the key, so a link can only ever be found inside its own window. */
const memoryKey = (bucket: MediaBucket, window: number, sizedPath: string) => `${bucket}:${window}:${sizedPath}`;
const renewing = new Map<string, number>(); // early renewals under way or refused: memory key → not before

type Waiting = { resolve: (url: string) => void; reject: (error: unknown) => void };

function batched(signMany: (paths: string[]) => ReturnType<SignMany>) {
  let queue: Map<string, Waiting> | null = null;
  return (path: string) =>
    new Promise<string>((resolve, reject) => {
      if (!queue) {
        const mine = new Map<string, Waiting>();
        queue = mine;
        setTimeout(() => {
          queue = null;
          signMany([...mine.keys()]).then(
            (items) => {
              const urls = new Map(items.map((i) => [i.path, i.signedUrl]));
              for (const [p, waiting] of mine) {
                const url = urls.get(p);
                if (url) waiting.resolve(url);
                else waiting.reject(new Error(`no signed link for ${p}`)); // thrown, so a failure is never cached
              }
            },
            (error) => {
              for (const waiting of mine.values()) waiting.reject(error);
            },
          );
        }, BATCH_MS);
      }
      queue.set(path, { resolve, reject });
    });
}

const signFull =
  (from: Bucket): SignMany =>
  async (paths, expiresIn) => {
    const { data, error } = await from.createSignedUrls(paths, expiresIn);
    if (error) throw new Error(error.message);
    return data ?? [];
  };

/** Storage signs resized links one at a time only. One that fails is left out, like a missing file in a full-size batch. */
const signResized =
  (from: Bucket, transform: ImageTransform): SignMany =>
  async (paths, expiresIn) => {
    const out: { path: string; signedUrl: string | null }[] = [];
    for (let i = 0; i < paths.length; i += RESIZED_AT_ONCE) {
      const lot = paths.slice(i, i + RESIZED_AT_ONCE);
      const signed = await Promise.all(
        lot.map((path) =>
          from.createSignedUrl(path, expiresIn, { transform }).then(
            (r) => r.data?.signedUrl ?? null,
            () => null,
          ),
        ),
      );
      signed.forEach((signedUrl, j) => out.push({ path: lot[j], signedUrl }));
      // Not one of them: Storage is refusing (a rate limit, an outage). Do not send it the rest; they get the ordinary link.
      if (signed.every((url) => !url)) break;
    }
    return out;
  };

/** Links for one window: from the shared cache, else signed now. Kept in this instance too. A path that fails is left out. */
async function linksFor(bucket: MediaBucket, paths: string[], from: Bucket, preset: ImagePreset | null, window: number, expiresIn: number) {
  const { windowS } = SIGN_POLICY[bucket];
  const size = presetKey(preset);
  const signMany = preset ? signResized(from, IMAGE_PRESETS[preset]) : signFull(from);
  const signOne = batched((batch) => signMany(batch, expiresIn));
  const links: Record<string, string> = {};
  let failure: unknown = null;
  await Promise.all(
    paths.map(async (path) => {
      // Kept as long as an entry made early needs to last until its window ends: a stale entry would be signed again mid-window.
      const read = unstable_cache(() => signOne(path), ['signed-url', bucket, `${size}${path}`, String(window)], { revalidate: windowS + leadS(windowS) });
      try {
        // Outside the page's render store on purpose. Inside it, Next tags the entry with the page's path, and every
        // revalidatePath('/', 'layout') (a visit opened, a quote line added) would throw all links away and mint new ones.
        const url = viaLocalProxy(await workUnitAsyncStorage.exit(read));
        links[path] = url;
        memory.set(memoryKey(bucket, window, `${size}${path}`), url);
      } catch (error) {
        failure = error;
      }
    }),
  );
  for (const key of memory.keys()) {
    if (memory.size <= MAX_ENTRIES) break;
    memory.delete(key);
  }
  return { links, failure };
}

/** In the last part of a window: sign the next window's links once this response has gone. Never awaited, never a reason to fail. */
function renewEarly(bucket: MediaBucket, paths: string[], from: Bucket, preset: ImagePreset | null, window: number, now: number) {
  const { signS, windowS } = SIGN_POLICY[bucket];
  const startsInS = Math.ceil(((window + 1) * windowS * 1000 - now) / 1000);
  if (startsInS > leadS(windowS)) return;
  const keyOf = (path: string) => memoryKey(bucket, window + 1, `${presetKey(preset)}${path}`);
  const due = paths.filter((path) => !memory.has(keyOf(path)) && (renewing.get(keyOf(path)) ?? 0) <= now);
  if (due.length === 0) return;
  if (renewing.size > MAX_ENTRIES) renewing.clear();
  for (const path of due) renewing.set(keyOf(path), now + RENEW_RETRY_MS);
  const renew = async () => {
    const { links, failure } = await linksFor(bucket, due, from, preset, window + 1, signS + startsInS);
    for (const path of Object.keys(links)) renewing.delete(keyOf(path));
    if (failure) console.warn(`[signed urls] ${bucket}: early renewal`, failure instanceof Error ? failure.message : failure);
  };
  try {
    after(renew);
  } catch {
    void renew(); // not inside a request (a script): nothing waits for it either way
  }
}

/**
 * Path → signed URL; a path that cannot be signed is left out. `from` is the bucket on whichever client is allowed to sign.
 * Storage is called only for links nobody has signed this window. `preset` = a smaller copy (image-presets.ts; `product-images`
 * only). Off, unknown, or one that could not be signed: the ordinary link.
 */
export async function cachedSignedUrls(bucket: MediaBucket, paths: string[], from: Bucket, opts: { preset?: ImagePreset } = {}): Promise<Record<string, string>> {
  const preset = activePreset(bucket, opts.preset);
  const size = presetKey(preset);
  const { signS, windowS } = SIGN_POLICY[bucket];
  const now = Date.now();
  const window = Math.floor(now / (windowS * 1000));
  const out: Record<string, string> = {};
  const wanted = [...new Set(paths.filter(Boolean))];
  const missing: string[] = [];
  for (const path of wanted) {
    const url = memory.get(memoryKey(bucket, window, `${size}${path}`));
    if (url) out[path] = url;
    else missing.push(path);
  }
  if (missing.length > 0) {
    const { links, failure } = await linksFor(bucket, missing, from, preset, window, signS);
    Object.assign(out, links);
    if (failure) console.error(`[signed urls] ${bucket}`, failure instanceof Error ? failure.message : failure);
  }
  renewEarly(bucket, wanted.filter((path) => out[path]), from, preset, window, now);
  if (preset) {
    const unsigned = missing.filter((path) => !out[path]);
    if (unsigned.length) Object.assign(out, await cachedSignedUrls(bucket, unsigned, from));
  }
  return out;
}

/** After a file is deleted. Its shared entry ends with its window and nothing refers to the path any more. */
export function forgetSignedUrls(bucket: MediaBucket, paths: string[]) {
  const now = Math.floor(Date.now() / (SIGN_POLICY[bucket].windowS * 1000));
  const sizes = allPresetKeys();
  for (const path of paths) for (const size of sizes) for (const window of [now, now + 1]) memory.delete(memoryKey(bucket, window, `${size}${path}`));
}
