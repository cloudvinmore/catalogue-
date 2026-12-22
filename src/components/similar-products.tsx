import { ProductCard } from '@/components/product-card';
import { SimilarStrip } from '@/components/similar-strip';
import { listCatalogueInStock, type Viewer } from '@/lib/catalogue';
import type { CatalogueCard } from '@/lib/catalogue-shared';
import type { Brand } from '@/lib/types';
import { pickSimilar } from '@/lib/similar';

/**
 * Staff product page: other in-stock products of the same brand, its first category first. Read through `listCatalogueInStock`,
 * so the brand lock, Present mode, the reference codes and this viewer's price rules apply as on the catalogue. A failed read
 * hides the strip and leaves the product page standing.
 */
export async function SimilarProducts({ viewer, productId, brand, category }: { viewer: Viewer; productId: string; brand: Brand; category?: string }) {
  let cards: CatalogueCard[];
  try {
    cards = await pickSimilar((opts) => listCatalogueInStock(viewer, { view: brand, brand, excludeId: productId, ...opts }), category);
  } catch (e) {
    console.error('similar products', e);
    return null;
  }
  return <SimilarStrip items={cards.map((c) => ({ id: c.id, card: <ProductCard card={c} virtualize={false} prefetch={false} /> }))} />;
}
