'use client';
import { createBrowserClient } from '@supabase/ssr';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/env';
import { supabaseBrowserFetch } from '@/lib/supabase/local-proxy';

let client: ReturnType<typeof createBrowserClient> | undefined;

/** Browser Supabase client (user session, RLS applies). Used for direct Storage uploads. */
export function getBrowserClient() {
  client ??= createBrowserClient(SUPABASE_URL, SUPABASE_ANON_KEY, supabaseBrowserFetch ? { global: { fetch: supabaseBrowserFetch } } : undefined);
  return client;
}
