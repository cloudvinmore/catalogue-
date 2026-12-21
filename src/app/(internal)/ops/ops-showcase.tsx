import { HomeHero } from '@/components/home-hero';
import { getHeroBannerSlides, getViewer, listCatalogueInStock } from '@/lib/catalogue';
import { assertPriceFree } from '@/lib/price-guard';
import { RecentStrip } from '../(home)/recent-strip';

/**
 * Team Home, below the queues: the Home banner and the newest products. PRICE-FREE FOR EVERYONE who opens /ops, the owner
 * included: the viewer is forced to `priced: false, priceMode: null`, so `listCatalogue` reads `products_public` with the card
 * columns only, and the cards are checked with `assertPriceFree` before they are rendered. No shortlist heart (closed to the Team).
 */
export async function OpsShowcase() {
  const viewer = await getViewer();
  if (!viewer) return null;
  const free = { ...viewer, priced: false, priceMode: null };
  const [hero, cards] = await Promise.all([getHeroBannerSlides('BOTH'), listCatalogueInStock(free, { view: 'BOTH', limit: 8, sort: 'newest' })]);
  assertPriceFree(cards, 'ops home');
  return (
    <>
      <HomeHero view="BOTH" slides={hero.slides} delayMs={hero.delayMs} headingAs="h2" ctaHref="/catalogue" />
      <RecentStrip cards={cards} view="BOTH" shortlist={false} title="Recently added" />
    </>
  );
}
