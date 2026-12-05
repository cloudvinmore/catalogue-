import 'server-only';

/** Validate that a server-signed image URL belongs to our configured Supabase storage host before fetching. */
export function isTrustedStorageUrl(url: string): boolean {
  try {
    const u = new URL(url);
    const configured = process.env.NEXT_PUBLIC_SUPABASE_URL ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL) : null;
    if (configured && u.origin !== configured.origin) return false;
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.pathname.includes('/storage/v1/');
  } catch {
    return false;
  }
}

/**
 * Fetch and convert signed storage images (stored as WebP/PNG in Supabase) to baseline JPEGs that jsPDF embeds
 * reliably. Never throws: missing, expired, slow, or malformed photos cleanly omit from the returned map.
 */
export async function loadPdfThumbs(
  urls: (string | null | undefined)[],
  opts: { width?: number; height?: number; fit?: 'cover' | 'contain'; background?: string; quality?: number } = {},
): Promise<Map<string, Uint8Array>> {
  const unique = [...new Set(urls.filter((u): u is string => Boolean(u) && isTrustedStorageUrl(u!)))];
  const out = new Map<string, Uint8Array>();
  if (unique.length === 0) return out;

  const width = opts.width ?? 140;
  const height = opts.height ?? 140;
  const fit = opts.fit ?? 'cover';
  const background = opts.background ?? '#FAF9F7';
  const quality = opts.quality ?? 84;

  let sharpMod: (typeof import('sharp'))['default'] | null = null;
  try {
    sharpMod = (await import('sharp')).default;
  } catch {
    sharpMod = null;
  }

  await Promise.all(
    unique.map(async (url) => {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(4500), cache: 'no-store' });
        if (!res.ok) return;
        const arr = new Uint8Array(await res.arrayBuffer());
        if (arr.byteLength === 0 || arr.byteLength > 5 * 1024 * 1024) return;
        if (sharpMod) {
          const jpg = await sharpMod(Buffer.from(arr))
            .rotate()
            .resize(width, height, { fit, position: 'centre', background })
            .flatten({ background })
            .jpeg({ quality })
            .toBuffer();
          out.set(url, new Uint8Array(jpg));
          return;
        }
        if (arr[0] === 0xff && arr[1] === 0xd8) out.set(url, arr);
      } catch {
        /* fallback cleanly to no thumbnail */
      }
    }),
  );
  return out;
}
