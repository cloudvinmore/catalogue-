/**
 * Local development only. When NEXT_PUBLIC_SUPABASE_URL points at this machine (the dev:local stand-in), a phone that opens
 * the app through a tunnel cannot reach 127.0.0.1. next.config.ts then proxies `/api/local-supabase/*` to that Supabase,
 * and the helpers below send browser traffic and image URLs through it. With a real Supabase (cloud or VPS) the URL is not
 * local, every helper is a no-op, and next.config.ts adds no rewrite.
 */
import { SUPABASE_URL } from '@/lib/env';

export const LOCAL_PROXY_PREFIX = '/api/local-supabase';

export function isLocalSupabaseUrl(url: string = SUPABASE_URL): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1' || host.endsWith('.localhost');
  } catch {
    return false;
  }
}

/** `http://127.0.0.1:54321/storage/v1/...` -> `/api/local-supabase/storage/v1/...` (local stand-in only). */
export function viaLocalProxy(url: string): string {
  if (!isLocalSupabaseUrl()) return url;
  const base = SUPABASE_URL.replace(/\/+$/, '');
  return url.startsWith(`${base}/`) ? `${LOCAL_PROXY_PREFIX}${url.slice(base.length)}` : url;
}

/** fetch for the browser Supabase client: same-origin proxy when the Supabase is local, plain fetch otherwise. */
export const supabaseBrowserFetch: typeof fetch | undefined = isLocalSupabaseUrl()
  ? (input, init) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const proxied = viaLocalProxy(raw);
      if (proxied === raw) return fetch(input, init);
      return typeof input === 'object' && 'url' in input ? fetch(new Request(proxied, input), init) : fetch(proxied, init);
    }
  : undefined;
