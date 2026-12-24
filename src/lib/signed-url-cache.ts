import 'server-only';
import { unstable_cache } from 'next/cache';
import { workUnitAsyncStorage } from 'next/dist/server/app-render/work-unit-async-storage.external';
import { viaLocalProxy } from '@/lib/supabase/local-proxy';

/*
 * One signed link per file, shared by every server instance (Next.js Data Cache) and every screen, staff and dealer alike.
 * A browser caches a picture by its whole URL, `?token=` included: a new token means a new download from Supabase.
 *
 * signS   = how long a link works.
 * windowS = how long everyone is handed that same link. The window is part of the cache key, so an entry from an earlier window
 *           is never served: a link handed out has at least signS - windowS left.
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

/*
 * Small photos for lists: Supabase resizes the file as it is served, so a grid downloads a fraction of the bytes. OFF unless
 * SMALL_PRODUCT_PHOTOS=true: resizing needs the Supabase Pro plan and is billed per original photo. While off, a list gets exactly
 * the link every other screen gets. Only the width is given, with `contain`: the default (`cover`) would crop the picture.
 * Never used for a product page, full-screen photo, editor, banner, slideshow, PDF or shared photo.
 */
const SMALL_PHOTO = { width: 400, resize: 'contain', quality: 75 } as const;
const smallPhotosOn = () => process.env.SMALL_PRODUCT_PHOTOS === 'true';
const SMALL_KEY = `w${SMALL_PHOTO.width}q${SMALL_PHOTO.quality}/`; // part of the cache key, so the two sizes never mix
const SMALL_AT_ONCE = 8;

type OneSigned = { data: { signedUrl: string } | null; error: { message: string } | null };
type Bucket = {
  createSignedUrls(paths: string[], expiresIn: number): Promise<{ data: { path: string | null; signedUrl: string | null }[] | null; error: { message: string } | null }>;
  createSignedUrl(path: string, expiresIn: number, options: { transform: typeof SMALL_PHOTO }): Promise<OneSigned>;
};

/** Links for these paths. Throws when the call fails. */
type SignMany = (paths: string[], expiresIn: number) => Promise<{ path: string | null; signedUrl: string | null }[]>;

/** Misses found within this window are signed with one Storage call. */
const BATCH_MS = 15;
const MAX_ENTRIES = 5000; // the catalogue alone is several hundred photos
const memory = new Map<string, { url: string; until: number }>(); // this instance's copy, key: <bucket>:<path>, oldest first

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
const signSmall =
  (from: Bucket): SignMany =>
  async (paths, expiresIn) => {
    const out: { path: string; signedUrl: string | null }[] = [];
    for (let i = 0; i < paths.length; i += SMALL_AT_ONCE) {
      const lot = paths.slice(i, i + SMALL_AT_ONCE);
      const signed = await Promise.all(lot.map((path) => from.createSignedUrl(path, expiresIn, { transform: SMALL_PHOTO })));
      signed.forEach((r, j) => out.push({ path: lot[j], signedUrl: r.data?.signedUrl ?? null }));
    }
    return out;
  };

/**
 * Path → signed URL; a path that cannot be signed is left out. `from` is the bucket on whichever client is allowed to sign.
 * Storage is called only for links nobody has signed this window. `small` = a list tile (see SMALL_PHOTO; product photos only).
 */
export async function cachedSignedUrls(bucket: MediaBucket, paths: string[], from: Bucket, opts: { small?: boolean } = {}): Promise<Record<string, string>> {
  const small = Boolean(opts.small) && bucket === 'product-images' && smallPhotosOn();
  const signMany = small ? signSmall(from) : signFull(from);
  const size = small ? SMALL_KEY : '';
  const { signS, windowS } = SIGN_POLICY[bucket];
  const now = Date.now();
  const window = Math.floor(now / (windowS * 1000));
  const until = (window + 1) * windowS * 1000;
  const out: Record<string, string> = {};
  const missing: string[] = [];
  for (const path of new Set(paths.filter(Boolean))) {
    const hit = memory.get(`${bucket}:${size}${path}`);
    if (hit && hit.until > now) out[path] = hit.url;
    else missing.push(path);
  }
  if (missing.length === 0) return out;

  const signOne = batched((batch) => signMany(batch, signS));
  let failure: unknown = null;
  await Promise.all(
    missing.map(async (path) => {
      const read = unstable_cache(() => signOne(path), ['signed-url', bucket, `${size}${path}`, String(window)], { revalidate: windowS });
      try {
        // Outside the page's render store on purpose. Inside it, Next tags the entry with the page's path, and every
        // revalidatePath('/', 'layout') (a visit opened, a quote line added) would throw all links away and mint new ones.
        const url = viaLocalProxy(await workUnitAsyncStorage.exit(read));
        const key = `${bucket}:${size}${path}`;
        out[path] = url;
        memory.delete(key);
        memory.set(key, { url, until });
      } catch (error) {
        failure = error;
      }
    }),
  );
  if (failure) console.error(`[signed urls] ${bucket}`, failure instanceof Error ? failure.message : failure);
  for (const key of memory.keys()) {
    if (memory.size <= MAX_ENTRIES) break;
    memory.delete(key);
  }
  return out;
}

/** After a file is deleted. Its shared entry ends with its window and nothing refers to the path any more. */
export function forgetSignedUrls(bucket: MediaBucket, paths: string[]) {
  for (const path of paths) {
    memory.delete(`${bucket}:${path}`);
    memory.delete(`${bucket}:${SMALL_KEY}${path}`);
  }
}
