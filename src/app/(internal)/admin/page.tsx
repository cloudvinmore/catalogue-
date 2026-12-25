import type { Metadata } from 'next';
import { NavIcon } from '@/components/nav-links';
import { SettingsGroup, SettingsRow } from '@/components/ui/settings-list';
import { cookies } from 'next/headers';
import { Building2, IdCard, Inbox, KeyRound, Landmark } from 'lucide-react';
import { requireRole } from '@/lib/auth/session';
import { staffCount } from '@/lib/auth/staff-count';
import { CARD_ALERT_SEEN } from '@/lib/card-alert-seen';
import { HERO_BANNERS_KEY, BRAND_VIEWS, normalizeHeroBanners } from '@/lib/catalogue-shared';
import { ADMIN_HUB, canOpen } from '@/lib/nav';
import { getDeviceOverview } from '@/lib/device/owner-reads';
import { dealerCounts, getPendingCounts } from '@/lib/pending';
import { getPromoCatalogueState } from '@/lib/promo';
import { promoCampaignStatus } from '@/lib/promo-shared';
import { isOutOfStock, stockSummary } from '@/lib/specs';
import { getCardScanSummary } from '@/lib/staff-card-scans';
import { createClient } from '@/lib/supabase/server';
import { INTERNAL_ROLES } from '@/lib/types';

export const metadata: Metadata = { title: 'Admin' };
export const dynamic = 'force-dynamic';

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

/** A state that is waiting on the owner, in the row's own line. */
const warn = (text: string) => <span className="font-medium text-gold-ink">{text}</span>;

/** Products with some colours marked out: the same rule the products list uses. Only those products are read, and no price. */
async function stockOut(supabase: Awaited<ReturnType<typeof createClient>>): Promise<{ full: number; part: number } | null> {
  const live = () => supabase.from('products').select('id, specs, product_variants(id, is_active)').eq('publish_status', 'PUBLISHED').eq('is_active', true);
  const [whole, some] = await Promise.all([
    supabase.from('products').select('id', { count: 'exact', head: true }).eq('publish_status', 'PUBLISHED').eq('is_active', true).eq('specs->>availability', 'Out of stock'),
    live().not('specs->out_of_stock_variants', 'is', null),
  ]);
  if (whole.error || some.error) return null;
  let full = whole.count ?? 0;
  let part = 0;
  for (const p of (some.data ?? []) as { specs: Record<string, unknown> | null; product_variants: { id: string; is_active: boolean }[] }[]) {
    if (isOutOfStock(p.specs?.availability)) continue; // already counted
    const state = stockSummary(p.specs, p.product_variants.filter((v) => v.is_active).map((v) => v.id));
    if (state === 'out_of_stock') full += 1;
    else if (state === 'partial') part += 1;
  }
  return { full, part };
}

/**
 * The owner's admin hub: every admin page in groups, one row each, with what is true there now. What waits on the owner comes first.
 * Owner only (middleware gates `/admin`, and this page checks again). The figures are counts on the owner's own session, by the same
 * rules as the pages they lead to; a read that fails falls back to the row's plain note. No price is read.
 */
export default async function AdminHubPage() {
  const profile = await requireRole(['super_admin']);
  const supabase = await createClient();
  const published = () => supabase.from('products').select('id', { count: 'exact', head: true }).eq('publish_status', 'PUBLISHED');
  const [live, hidden, stock, staff, settings, counts, dealers, devices, owners, scans, jar, aiRequests, promoState] = await Promise.all([
    published().eq('is_active', true),
    published().eq('is_active', false),
    stockOut(supabase),
    supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('is_active', true).in('role', INTERNAL_ROLES.filter((r) => r !== 'super_admin')),
    supabase.from('app_settings').select('key, value').in('key', [HERO_BANNERS_KEY, 'company_bank_details']),
    getPendingCounts(profile),
    dealerCounts(supabase).catch(() => null),
    getDeviceOverview(supabase),
    supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('is_active', true).eq('role', 'super_admin'),
    getCardScanSummary(),
    cookies(),
    supabase.from('ai_access_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    getPromoCatalogueState(),
  ]);
  // The same rule as Home: shown until the person marks that scan as seen.
  const cancelledScan = !!scans?.revoked_7d && !!scans.latest_revoked_at && decodeURIComponent(jar.get(CARD_ALERT_SEEN)?.value ?? '') !== scans.latest_revoked_at;
  const setting = (key: string) => (settings.data ?? []).find((r) => r.key === key)?.value as Record<string, unknown> | undefined;
  const bank = setting('company_bank_details') as { account_number?: string; upi_id?: string } | undefined;
  const noBank = !settings.error && !bank?.account_number?.trim() && !bank?.upi_id?.trim();
  const slides = normalizeHeroBanners(setting(HERO_BANNERS_KEY));
  const slideCount = BRAND_VIEWS.reduce((n, v) => n + slides[v].length, 0);
  const dealersWaiting = dealers ? dealers.approvals + dealers.seats + dealers.staff : 0;
  const outParts = stock ? [stock.full ? `${stock.full} fully out` : '', stock.part ? `${stock.part} partly out` : ''].filter(Boolean) : [];

  const promoStatus = promoCampaignStatus(promoState.settings);
  const promoSummary =
    promoState.count === 0
      ? promoStatus === 'paused'
        ? 'Off · No models yet'
        : 'No models yet'
      : [
          promoStatus !== 'live' ? { paused: 'Off', scheduled: 'Scheduled', ended: 'Ended' }[promoStatus] : null,
          count(promoState.count, 'model', 'models'),
          count(promoState.pieces, 'piece left', 'pieces left'),
        ]
          .filter(Boolean)
          .join(', ');

  const now: Record<string, React.ReactNode> = {
    '/admin/products': live.error || live.count === null ? null : [`${live.count} live`, hidden.count ? `${hidden.count} hidden` : '', ...outParts].filter(Boolean).join(', '),
    '/admin/promotions': promoSummary,
    '/admin/products/banners': settings.error ? null : slideCount ? count(slideCount, 'slide', 'slides') : 'No slides yet',
    '/admin/employees': staff.error || staff.count === null ? null : staffCount(staff.count, owners.count),
    '/admin/staff-media': counts.staffNeedPhoto ? `${count(counts.staffNeedPhoto, 'staff photo', 'staff photos')} missing` : 'Every active person has a photo',
    '/admin/dealers': dealers ? [`${dealers.active} active`, dealersWaiting ? `${dealersWaiting} waiting` : ''].filter(Boolean).join(', ') : null,
    '/admin/devices': devices ? { off: 'Lock is off', audit: 'Watch only', enforce: 'Lock is on' }[devices.mode] : null,
  };

  return (
    <div className="flex flex-col gap-6 pb-24 lg:pb-10">
      <h1 className="page-title">Admin</h1>
      {counts.decisions || noBank || cancelledScan ? (
        <SettingsGroup title="Needs attention">
          {counts.decisions ? <SettingsRow href="/pending" prefetch={false} icon={<Inbox />} label={`${count(counts.decisions, 'decision', 'decisions')} waiting for you`} value="Dealers, products, staff and complaints" /> : null}
          {cancelledScan ? <SettingsRow href="/admin/employees?scans=cancelled" prefetch={false} icon={<IdCard />} label="A card that was not active when scanned" value={warn('See who scanned it and where.')} /> : null}
          {noBank ? <SettingsRow href="/account#company" prefetch={false} icon={<Landmark />} label="Bank & UPI details" value={warn('Not set. Customers cannot see where to pay.')} /> : null}
        </SettingsGroup>
      ) : null}
      <div className="grid items-start gap-6 md:grid-cols-2">
        {ADMIN_HUB.map((group) => {
          const items = group.items.filter((i) => canOpen(profile, i.href));
            return items.length ? (
              <SettingsGroup key={group.title} title={group.title}>
                {items.map((i) => (
                  <SettingsRow key={i.href} href={i.href} prefetch={false} icon={<NavIcon icon={i.icon} />} label={i.label} value={now[i.href] ?? i.note} />
                ))}
              </SettingsGroup>
            ) : null;
          })}
        <SettingsGroup title="Company">
          <SettingsRow href="/account#company" prefetch={false} icon={<Building2 />} label="Company & rules" value="Quotation details, bank, terms and discount limits" />
          {/* Linked from here only: ADMIN_HUB also feeds the More menu, and no other screen names this page. */}
          <SettingsRow
            href={aiRequests.count ? '/admin/ai-access?tab=requests' : '/admin/ai-access'}
            prefetch={false}
            icon={<KeyRound />}
            label="AI assistant access"
            value={aiRequests.count ? warn(`${count(aiRequests.count, 'request', 'requests')} waiting`) : 'Claude and ChatGPT for you and your managers'}
          />
        </SettingsGroup>
      </div>
    </div>
  );
}
