/**
 * Fetching a signed Storage image that is also shown in an <img>: a cached copy from the <img> may have been stored without
 * the CORS headers, and a CDN that ignores `Vary: Origin` can hand that copy to fetch() (QA P1-3). The <img> tags that feed an
 * editor or a PDF carry `crossOrigin="anonymous"`; this asks with CORS, and on a failure once more past the HTTP cache.
 * Client-safe, no dependency.
 */
export async function fetchImageBlob(url: string): Promise<Blob> {
  const once = async (init: RequestInit) => {
    const res = await fetch(url, init);
    if (!res.ok) throw new Error(String(res.status));
    return res.blob();
  };
  try {
    return await once({ mode: 'cors' });
  } catch {
    return once({ mode: 'cors', cache: 'reload' });
  }
}
