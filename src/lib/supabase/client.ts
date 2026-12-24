'use client';
import type { createBrowserClient } from '@supabase/ssr';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/env';
import { loadError } from '@/lib/net-action';
import { supabaseBrowserFetch } from '@/lib/supabase/local-proxy';

type BrowserClient = ReturnType<typeof createBrowserClient>;

let client: Promise<BrowserClient> | undefined;

/**
 * Browser Supabase client (user session, RLS applies). Used for direct Storage uploads only, so the library is fetched the first
 * time one is needed and never with a page (scripts/check-bundle.ts holds this). A failed fetch is forgotten, so the next try starts
 * again; its message is safe to show.
 */
export function getBrowserClient(): Promise<BrowserClient> {
  client ??= import('@supabase/ssr').then(
    (m) => m.createBrowserClient(SUPABASE_URL, SUPABASE_ANON_KEY, supabaseBrowserFetch ? { global: { fetch: supabaseBrowserFetch } } : undefined),
    (e: unknown) => {
      client = undefined;
      throw loadError(e);
    },
  );
  return client;
}
