import type { Metadata } from 'next';
import { PriceToggle } from '@/components/dealer/price-toggle';
import { DealerWatermark } from '@/components/dealer/watermark';
import { WishlistGrid } from '@/components/dealer/wishlist-grid';
import { PageBackLink } from '@/components/page-back-link';
import { listDealerCatalogue } from '@/lib/dealer/catalogue';
import { getDealerViewer } from '@/lib/dealer/viewer';
import { dealerWishlistIds } from '@/lib/dealer/wishlist';

export const metadata: Metadata = { title: 'Wishlist' };

/** Keeps each read's address and row count small. */
const CHUNK = 60;

export default async function DealerWishlistPage() {
  const viewer = await getDealerViewer();
  if (!viewer) return null;
  const ids = (await dealerWishlistIds()) ?? [];
  // Through `dealer_products`, so a design hidden from this firm (055) is simply not here.
  const chunks = Array.from({ length: Math.ceil(ids.length / CHUNK) }, (_, i) => ids.slice(i * CHUNK, (i + 1) * CHUNK));
  const pages = await Promise.all(chunks.map((chunk) => listDealerCatalogue(viewer, { ids: chunk, limit: chunk.length })));
  const byId = new Map(pages.flatMap((p) => p.cards).map((c) => [c.id, c]));
  const cards = ids.flatMap((id) => byId.get(id) ?? []);

  return (
    <div className="flex flex-col gap-5">
      <DealerWatermark viewer={viewer} />
      <div className="flex flex-col gap-1">
        <PageBackLink href="/dealer" label="Home" preferHistoryBack />
        <header className="flex flex-wrap items-end justify-between gap-3">
          <h1 className="page-title">Wishlist</h1>
          {viewer.hasPrices ? <PriceToggle hidden={viewer.hidden} /> : null}
        </header>
      </div>
      <WishlistGrid cards={cards} />
    </div>
  );
}
