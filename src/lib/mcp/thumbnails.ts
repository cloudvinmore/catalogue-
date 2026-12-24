import 'server-only';
import sharp from 'sharp';
import { sharedOutsideRender } from '@/lib/global-cache';
import { cachedSignedUrls } from '@/lib/signed-url-cache';
import { createAdminClient } from '@/lib/supabase/admin';

const SIZE = 256;
const MAX_SOURCE_BYTES = 6 * 1024 * 1024; // the bucket holds photos up to 1 MB
const KEEP = 300; // about 4 MB
const WEEK = 7 * 24 * 60 * 60;

/** This instance's copy, oldest first. A photo's path is new on every upload, so a picture never goes stale. */
const memory = new Map<string, string>();

/** 256 x 256 JPEG on white, the whole piece in view. */
export async function toThumbnail(source: Buffer): Promise<Buffer> {
  return sharp(source, { limitInputPixels: 50_000_000 })
    .rotate()
    .resize(SIZE, SIZE, { fit: 'contain', background: '#ffffff' })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 72, mozjpeg: true })
    .toBuffer();
}

async function download(url: string): Promise<Buffer> {
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`photo answered ${res.status}`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_SOURCE_BYTES) throw new Error('photo too large');
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_SOURCE_BYTES) throw new Error('photo too large');
  return bytes;
}

async function thumbnail(path: string, url: string): Promise<string> {
  const held = memory.get(path);
  if (held) {
    memory.delete(path);
    memory.set(path, held);
    return held;
  }
  // Shared by every instance, so one photo is downloaded from Storage about once a week however often it is looked at.
  const made = await sharedOutsideRender(['mcp-thumb', String(SIZE), path], WEEK, async () => (await toThumbnail(await download(url))).toString('base64'));
  memory.set(path, made);
  for (const key of memory.keys()) {
    if (memory.size <= KEEP) break;
    memory.delete(key);
  }
  return made;
}

/** Storage path → base64 JPEG. Pass only paths a 066 function returned to this request. A photo that fails is left out. */
export async function thumbnails(paths: string[]): Promise<Record<string, string>> {
  const wanted = [...new Set(paths.filter(Boolean))];
  if (wanted.length === 0) return {};
  const urls = await cachedSignedUrls('product-images', wanted, createAdminClient().storage.from('product-images'));
  const made = await Promise.all(
    wanted.map(async (path) => {
      if (!urls[path]) return null;
      try {
        return [path, await thumbnail(path, urls[path])] as const;
      } catch (e) {
        console.error('[mcp] thumbnail', e instanceof Error ? e.message : e);
        return null;
      }
    }),
  );
  return Object.fromEntries(made.filter((m) => m !== null));
}
