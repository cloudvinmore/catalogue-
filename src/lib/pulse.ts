import 'server-only';
import { cache } from 'react';
import type { Viewer } from '@/lib/catalogue';
import { assertPriceFree } from '@/lib/price-guard';
import { createClient } from '@/lib/supabase/server';
import type { Brand } from '@/lib/types';

export type TopProductPulse = {
  id: string;
  skuCode: string;
  name: string;
  brand: Brand;
  quoteHits: number;
  visitHits: number;
};

export type DailyPulseData = {
  allowed: boolean;
  scope: 'all' | 'team' | 'none';
  visitsToday: { total: number; showroom: number; phone: number; expo: number; field: number };
  topProducts: TopProductPulse[];
};

/**
 * Owner & Manager Daily Pulse (`public.get_daily_pulse()` SECURITY DEFINER RPC).
 * Server-enforces team scope and permission boundaries in both Postgres AND TypeScript:
 *   - Owner: all company activity
 *   - Managers: self + direct reports only
 *   - no money figure is passed on: the PI conversion numbers the RPC still returns are dropped (028 retired PIs)
 *   - the idle drafts the RPC also returns are not passed on (Home counts drafts itself)
 */
export const getDailyPulse = cache(async (viewer: Viewer): Promise<DailyPulseData | null> => {
  const { profile } = viewer;
  if (profile.role !== 'super_admin' && profile.role !== 'manager') return null;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_daily_pulse');
  if (error || !data || typeof data !== 'object') return null;

  const raw = data as Partial<DailyPulseData>;
  if (!raw.allowed) return null;

  const topProducts = Array.isArray(raw.topProducts) ? raw.topProducts : [];
  assertPriceFree(topProducts, 'pulse-top-products');

  return {
    allowed: true,
    scope: raw.scope === 'all' ? 'all' : 'team',
    visitsToday: {
      total: Number(raw.visitsToday?.total ?? 0),
      showroom: Number(raw.visitsToday?.showroom ?? 0),
      phone: Number(raw.visitsToday?.phone ?? 0),
      expo: Number(raw.visitsToday?.expo ?? 0),
      field: Number(raw.visitsToday?.field ?? 0),
    },
    topProducts,
  };
});
