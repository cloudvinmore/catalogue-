import { getViewer, listCatalogueInStock } from '@/lib/catalogue';
import { assertPriceFree } from '@/lib/price-guard';
import { RecentStrip } from '../(home)/recent-strip';

/**
 * Team Home, last: the newest products, by code. PRICE-FREE FOR EVERYONE who opens /ops, the owner included: the viewer is forced to
 * `priced: false, priceMode: null`, so `listCatalogue` reads `products_public` with the card columns only, and the cards are checked
 * with `assertPriceFree` before they are rendered. No banner and no shortlist heart: this screen is for work.
 */
export async function OpsShowcase() {
  const viewer = await getViewer();
  if (!viewer) return null;
  const free = { ...viewer, priced: false, priceMode: null };
  const cards = await listCatalogueInStock(free, { view: 'BOTH', limit: 8, sort: 'newest' });
  assertPriceFree(cards, 'ops home');
  return <RecentStrip cards={cards} view="BOTH" shortlist={false} showCode title="New and updated" />;
}
