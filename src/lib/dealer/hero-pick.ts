// Which stored Home banners a dealer firm may be shown. Pure, so the brand isolation rule can be checked on its own.
import { MAX_HERO_SLIDES, type BrandView, type HeroSlideMeta, type NormalizedHeroBanners } from '@/lib/catalogue-shared';
import { BRANDS } from '@/lib/types';

/** A slide counts for a view only when its files are named for that view, as the upload action names them. */
const filedUnder = (view: BrandView, slide: HeroSlideMeta) =>
  [slide.path, ...(slide.posterPath ? [slide.posterPath] : [])].every((path) => path.startsWith(`banners/${view.toLowerCase()}-`));

/**
 * One brand: that brand's slides. All three: the "All brands" slides, else the three brands' own taking turns. Two: those two
 * brands' slides taking turns. A brand outside `allowed` is never read, and "All brands" slides need all three.
 */
export function dealerHeroPick(banners: NormalizedHeroBanners, allowed: readonly string[]): HeroSlideMeta[] {
  const brands = BRANDS.filter((b) => allowed.includes(b));
  const own = (view: BrandView) => banners[view].filter((s) => filedUnder(view, s));
  if (brands.length === BRANDS.length) {
    const all = own('BOTH');
    if (all.length) return all;
  }
  const lists = brands.map(own);
  const turns = Math.max(0, ...lists.map((l) => l.length));
  return Array.from({ length: turns }, (_, i) => lists.flatMap((l) => (l[i] ? [l[i]] : [])))
    .flat()
    .slice(0, MAX_HERO_SLIDES);
}
