import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireSession } from '@/lib/auth/session';
import { canUseTempMarketingMedia } from '@/lib/temp-marketing-media/access';
import { loadTempMediaProducts } from '@/lib/temp-marketing-media/data';
import { TempMediaTrackerView } from '@/components/temp-marketing-media/tracker-view';

export const metadata: Metadata = { title: 'Media tracker' };
export const dynamic = 'force-dynamic';

/**
 * TEMPORARY Digital Marketing photo-update & tracking route.
 * Strictly gated by TEMP_MARKETING_MEDIA_ENABLED + Digital Marketing role (`marketing_staff` with `manage_media`).
 * Returns 404 when disabled or accessed by any other role.
 */
export default async function TempMarketingMediaPage() {
  const profile = await requireSession();
  if (!canUseTempMarketingMedia(profile)) notFound();

  const { items, trackerTableReady } = await loadTempMediaProducts();

  return (
    <div className="flex flex-col gap-4">
      <header className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <h1 className="font-display text-[28px] leading-none font-bold tracking-[-0.02em] text-ink sm:text-4xl">
            Media tracker
          </h1>
          <span
            aria-label={`${items.length} total ${items.length === 1 ? 'product' : 'products'}`}
            className="inline-flex h-6 shrink-0 items-center rounded-full border border-line bg-tint px-2 text-xs font-semibold text-ink-2 tabular-nums"
          >
            {items.length}
          </span>
        </div>
      </header>

      <TempMediaTrackerView initial={items} trackerTableReady={trackerTableReady} />
    </div>
  );
}
