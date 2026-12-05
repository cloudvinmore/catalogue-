import 'server-only';
import { canAccess } from '@/lib/auth/permissions';
import type { Viewer } from '@/lib/catalogue';
import { assertPriceFree } from '@/lib/price-guard';
import { createClient } from '@/lib/supabase/server';
import type { Brand } from '@/lib/types';

export type IdleDraftPulse = {
  id: string;
  customerId: string;
  customerName: string;
  whatsappNumber: string | null;
  daysIdle: number;
  updatedAt: string;
};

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
  conversionsWeek: { count: number; totalAmount?: number };
  idleDrafts: IdleDraftPulse[];
  topProducts: TopProductPulse[];
};

/**
 * Owner & Manager Daily Pulse (`public.get_daily_pulse()` SECURITY DEFINER RPC).
 * Server-enforces team scope and permission boundaries in both Postgres AND TypeScript:
 *   - Owner: all company activity
 *   - Managers: self + direct reports only
 *   - totalAmount is stripped unless caller holds view_mrp (Warehouse/Production/Graphics never receive ₹ figures)
 *   - idleDrafts are cleared unless caller holds create_orders
 */
export async function getDailyPulse(viewer: Viewer): Promise<DailyPulseData | null> {
  const { profile } = viewer;
  if (profile.role !== 'super_admin' && profile.role !== 'manager') return null;

  const canMrp = profile.role === 'super_admin' || canAccess(profile, 'view_mrp');
  const canOrders = profile.role === 'super_admin' || canAccess(profile, 'create_orders');
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_daily_pulse');
  if (error || !data || typeof data !== 'object') return null;

  const raw = data as Partial<DailyPulseData>;
  if (!raw.allowed) return null;

  const conv: { count: number; totalAmount?: number } = {
    count: Number(raw.conversionsWeek?.count ?? 0),
  };
  if (canMrp && raw.conversionsWeek?.totalAmount != null) {
    conv.totalAmount = Number(raw.conversionsWeek.totalAmount);
  }

  const idleDrafts = canOrders && Array.isArray(raw.idleDrafts) ? raw.idleDrafts : [];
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
    conversionsWeek: conv,
    idleDrafts,
    topProducts,
  };
}
