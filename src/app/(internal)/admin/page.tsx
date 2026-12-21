import type { Metadata } from 'next';
import { NavIcon } from '@/components/nav-links';
import { SettingsGroup, SettingsRow } from '@/components/ui/settings-list';
import { Building2 } from 'lucide-react';
import { requireRole } from '@/lib/auth/session';
import { HERO_BANNERS_KEY, BRAND_VIEWS, normalizeHeroBanners } from '@/lib/catalogue-shared';
import { ADMIN_HUB, canOpen } from '@/lib/nav';
import { createClient } from '@/lib/supabase/server';
import { INTERNAL_ROLES } from '@/lib/types';

export const metadata: Metadata = { title: 'Admin' };
export const dynamic = 'force-dynamic';

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

/**
 * The owner's admin hub: every admin page in three groups, one row each (the Settings-hub rows), opened from the dock's Admin tab.
 * Owner only (middleware gates `/admin`, and this page checks again). A few rows carry a live figure from cheap head counts on the
 * owner's own session; any read that fails falls back to the row's plain note. No price is read.
 */
export default async function AdminHubPage() {
  const profile = await requireRole(['super_admin']);
  const supabase = await createClient();
  const [products, outOfStock, staff, banners] = await Promise.all([
    supabase.from('products').select('id', { count: 'exact', head: true }).eq('publish_status', 'PUBLISHED').eq('is_active', true),
    supabase.from('products').select('id', { count: 'exact', head: true }).eq('publish_status', 'PUBLISHED').eq('is_active', true).eq('specs->>availability', 'Out of stock'),
    supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('is_active', true).in('role', INTERNAL_ROLES.filter((r) => r !== 'super_admin')),
    supabase.from('app_settings').select('value').eq('key', HERO_BANNERS_KEY).maybeSingle(),
  ]);

  const live: Record<string, string | null> = {
    '/admin/products':
      products.error || products.count === null
        ? null
        : `${count(products.count, 'product', 'products')} live${!outOfStock.error && outOfStock.count ? `, ${outOfStock.count} out of stock` : ''}`,
    '/admin/employees': staff.error || staff.count === null ? null : `${count(staff.count, 'active person', 'active people')}`,
    '/admin/products/banners': banners.error
      ? null
      : (() => {
          const set = normalizeHeroBanners(banners.data?.value);
          const slides = BRAND_VIEWS.reduce((n, v) => n + set[v].length, 0);
          return slides ? count(slides, 'slide', 'slides') : 'No slides yet';
        })(),
  };

  return (
    <div className="flex flex-col gap-6 pb-24 lg:pb-10">
      <h1 className="page-title">Admin</h1>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        {ADMIN_HUB.map((group) => {
          const items = group.items.filter((i) => canOpen(profile, i.href));
          return items.length ? (
            <SettingsGroup key={group.title} title={group.title}>
              {items.map((i) => (
                <SettingsRow key={i.href} href={i.href} prefetch={false} icon={<NavIcon icon={i.icon} />} label={i.label} value={live[i.href] ?? i.note} />
              ))}
            </SettingsGroup>
          ) : null;
        })}
        <SettingsGroup title="Company">
          <SettingsRow href="/account#company" prefetch={false} icon={<Building2 />} label="Company & rules" value="PDF details, bank, terms, discount limits" />
        </SettingsGroup>
      </div>
    </div>
  );
}
