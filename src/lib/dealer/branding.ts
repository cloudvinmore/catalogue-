import 'server-only';
import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';
import { STAFF_AVATAR_BUCKET } from '@/lib/staff-card';
import { signMediaPaths } from '@/lib/storage-urls';
import type { DealerBrandingFirm } from './shared';

/**
 * Dealer firms as INDFURN media people see them (038): branding fields only, through the person's own session (the function
 * refuses anyone else). Null when it could not be read. Cached per request: the badge and /pending ask once between them.
 */
export const listDealerBranding = cache(async (): Promise<Omit<DealerBrandingFirm, 'logoUrl'>[] | null> => {
  const { data, error } = await (await createClient()).rpc('marketing_list_dealer_firms');
  if (error) {
    console.error('[dealer logos] list', error.message);
    return null;
  }
  return data as Omit<DealerBrandingFirm, 'logoUrl'>[];
});

export async function withLogoUrls(firms: Omit<DealerBrandingFirm, 'logoUrl'>[]): Promise<DealerBrandingFirm[]> {
  const urls = await signMediaPaths(STAFF_AVATAR_BUCKET, firms.flatMap((f) => (f.logo_path ? [f.logo_path] : [])));
  return firms.map((f) => ({ ...f, logoUrl: f.logo_path ? (urls[f.logo_path] ?? null) : null }));
}

/** A new, trading firm with no logo yet: what lands in Marketing's "Needs Photos". */
export const needsLogo = (f: { status: string; logo_path: string | null }) => f.status === 'ACTIVE' && !f.logo_path;
