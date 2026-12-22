import { DealerProductCard } from '@/components/dealer/dealer-card';
import { SimilarStrip } from '@/components/similar-strip';
import type { Brand } from '@/lib/types';
import { listDealerCatalogueInStock, type DealerCard } from '@/lib/dealer/catalogue';
import type { DealerViewer } from '@/lib/dealer/viewer';
import { pickSimilar } from '@/lib/similar';

/**
 * Dealer product page: the same strip from the dealer views only, so the firm's access rules, this login's prices (or none) and
 * its reference codes apply as on its catalogue. A failed read hides the strip.
 */
export async function DealerSimilarProducts({ viewer, productId, brand, category }: { viewer: DealerViewer; productId: string; brand: Brand; category?: string }) {
  let cards: DealerCard[];
  try {
    cards = await pickSimilar((opts) => listDealerCatalogueInStock(viewer, { brand, excludeId: productId, ...opts }), category);
  } catch (e) {
    console.error('similar products', e);
    return null;
  }
  return <SimilarStrip items={cards.map((c) => ({ id: c.id, card: <DealerProductCard card={c} virtualize={false} prefetch={false} /> }))} />;
}
