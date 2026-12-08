import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import { CountBadge } from '@/components/count-badge';
import { MEDIA_ACCESS, canAccess, canApproveDealers, canManageStaffPhotos, pendingTabs } from '@/lib/auth/permissions';
import { requireSession } from '@/lib/auth/session';
import { getPendingCounts } from '@/lib/pending';
import { pendingSummary } from '@/lib/pending-shared';
import { AdminNav } from './admin-nav';

/**
 * Shared shell for /admin. The owner holds every flag; a catalogue editor (manage_products) gets in for the product pages and
 * QR stickers only, Graphics (manage_media) for the product list, photo editor, Home banners and
 * staff photos & IDs, and a manager who handles customers for Dealers. Middleware already keeps editors to /admin/products/* and /admin/qr-studio, and every owner page
 * (staff, leads, settings) and action checks requireRole / authorize(['super_admin']) itself, so this layout is not
 * the only gate for any page.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const profile = await requireSession();
  const media = canAccess(profile, MEDIA_ACCESS);
  const dealers = canApproveDealers(profile);
  if (!media && !dealers) redirect('/?denied=manage_products');
  const hasQueue = pendingTabs(profile).length > 0;
  const counts = hasQueue ? await getPendingCounts(profile) : null;
  return (
    <div className="flex flex-col gap-5">
      {counts?.total ? (
        <Link
          href="/pending"
          className="press flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 rounded-card border border-primary/35 bg-gold-soft/70 px-4 py-2.5 text-sm text-ink"
        >
          <CountBadge n={counts.total} className="h-6 min-w-6 text-[13px]" />
          <span className="min-w-0 flex-1 text-pretty">
            <span className="font-semibold">{counts.total} Pending</span> · {pendingSummary(counts).join(' · ')}
          </span>
          <span className="inline-flex items-center gap-1 font-semibold text-primary">
            Review <ArrowRight className="size-4" aria-hidden />
          </span>
        </Link>
      ) : null}
      <AdminNav owner={profile.role === 'super_admin'} qr={canAccess(profile, 'manage_products')} staffPhotos={canManageStaffPhotos(profile)} pending={hasQueue} media={media} dealers={dealers} />
      {children}
    </div>
  );
}
