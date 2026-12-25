import { ScrollRail } from '@/components/ui/scroll-rail';
import Link from 'next/link';
import { MessageCircle, Phone } from 'lucide-react';
import { DealerProductCard } from '@/components/dealer/dealer-card';
import { HomeActions } from '@/components/dealer/home-actions';
import { PriceToggle } from '@/components/dealer/price-toggle';
import { DealerWatermark } from '@/components/dealer/watermark';
import { HomeHero } from '@/components/home-hero';
import { BrandWordmark } from '@/components/brand-wordmark';
import { buttonVariants } from '@/components/ui/button';
import { BRAND_DISPLAY, type BrandView } from '@/lib/catalogue-shared';
import { dealerBrandCounts, dealerCategories, listDealerCatalogueInStock } from '@/lib/dealer/catalogue';
import { dealerComplaintsOpen } from '@/lib/dealer/features';
import { getDealerHero } from '@/lib/dealer/hero';
import { DEALER_BRANDS } from '@/lib/dealer/shared';
import { getDealerViewer } from '@/lib/dealer/viewer';
import { whatsappLink } from '@/lib/money';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

/** What sits above the banner on a desktop screen (the firm's name), so the banner and its bar still end above the dock. */
const HEADROOM = 100;

const list = new Intl.ListFormat('en-GB', { style: 'long', type: 'conjunction' });
/** "VESLA", "VESLA & Wonderwud", "VESLA, Wonderwud & General". */
const brandLine = (names: string[]) => list.format(names).replace(' and ', ' & ');

export default async function DealerHomePage() {
  const viewer = await getDealerViewer();
  if (!viewer) return null; // the layout says why
  const { me, org, salesperson } = viewer.context;
  const brands = DEALER_BRANDS.filter((b) => viewer.visibleBrands.includes(b.value));
  const isOwner = me.role === 'dealer_owner';
  const supabase = await createClient();

  // Firm owners only: a team login has Complaints in its dock. Waiting pickup QRs are carried by the Bell. Null = no tile.
  const openComplaints = async () => {
    if (!isOwner || !(await dealerComplaintsOpen())) return null;
    return supabase.from('dealer_complaints').select('id', { count: 'exact', head: true }).not('status', 'in', '(CLOSED,REJECTED)');
  };

  const [hero, cards, categories, counts, complaints, firmOwner] = await Promise.all([
    getDealerHero(viewer),
    listDealerCatalogueInStock(viewer, { limit: 10 }),
    dealerCategories(),
    brands.length > 1 ? dealerBrandCounts(brands.map((b) => b.value)) : null,
    openComplaints(),
    // A team login sends its cart to the firm's owner. Row security limits this to its own firm; the name only.
    isOwner ? null : supabase.from('profiles').select('full_name').eq('role', 'dealer_owner').eq('is_active', true).limit(1).maybeSingle(),
  ]);

  const portalBrands = brands.length > 1 ? brands.filter((b) => (counts?.[b.value] ?? 0) > 0) : [];
  const showPromoCard = viewer.promoOpen && viewer.promoCount > 0;
  const view: BrandView = brands.length === 1 ? brands[0].value : 'BOTH';
  const twoBrands = brands.length === 2 ? brandLine(brands.map((b) => b.label)) : undefined;
  const ownerName = (firmOwner?.data as { full_name: string | null } | null | undefined)?.full_name ?? null;
  const phone = salesperson?.phone ?? null;

  return (
    <div className="-mx-4 flex flex-col gap-8 overflow-x-clip px-4 md:-mx-8 md:gap-10 md:px-8">
      <DealerWatermark viewer={viewer} />

      {/* On a phone the price switch shares the partner line, so a long firm name keeps the full width. */}
      <header className="-mb-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 md:-mb-4">
        {brands.length ? (
          <p className="text-xs font-semibold text-balance text-muted">
            <span translate="no">{brandLine(brands.map((b) => b.label))}</span> · {brands.length === 1 ? 'Authorised partner' : 'Partner'}
          </p>
        ) : null}
        {viewer.hasPrices ? (
          <div className="col-start-2 row-start-1 md:row-span-2 md:self-end">
            <PriceToggle hidden={viewer.hidden} />
          </div>
        ) : null}
        <h1 className="col-span-2 min-w-0 font-display text-[28px] leading-[1.1] text-balance break-words md:col-span-1 md:col-start-1 md:text-[40px]">{org.firm}</h1>
      </header>

      <HomeHero view={view} title={twoBrands} slides={hero.slides} delayMs={hero.delayMs} headroom={HEADROOM} headingAs="h2" ctaHref="/dealer/catalogue" ctaLabel={twoBrands ? `Open the ${twoBrands} catalogue` : undefined} />

      {portalBrands.length > 1 || showPromoCard || categories.length ? (
        <div className="flex flex-col gap-3">
          {portalBrands.length > 1 || showPromoCard ? (
            <nav
              aria-label="Your collections"
              className={cn(
                'grid gap-3',
                portalBrands.length + (showPromoCard ? 1 : 0) === 1
                  ? 'grid-cols-1'
                  : portalBrands.length + (showPromoCard ? 1 : 0) === 4
                    ? 'grid-cols-2 lg:grid-cols-4'
                    : portalBrands.length + (showPromoCard ? 1 : 0) === 3
                      ? 'grid-cols-2 sm:grid-cols-3'
                      : 'grid-cols-2',
              )}
            >
              {portalBrands.map((b) => (
                <Link
                  key={b.value}
                  href={`/dealer/catalogue?brand=${b.value}`}
                  className={cn(
                    'press flex min-h-32 min-w-0 flex-col justify-between gap-4 rounded-panel border border-line bg-surface p-4 shadow-contact hover:border-line-strong sm:p-5',
                    portalBrands.length === 3 && !showPromoCard && '[&:nth-child(3)]:col-span-2 sm:[&:nth-child(3)]:col-span-1',
                  )}
                >
                  <span className="flex min-w-0 flex-col gap-2">
                    {b.value === 'GENERAL' ? (
                      <span className="face-general text-[22px] leading-none font-bold break-words min-[390px]:text-[26px] md:text-[32px]">{b.label}</span>
                    ) : (
                      <BrandWordmark
                        brand={b.value}
                        className={b.value === 'WESTLA' ? '[--wm-h:17px] md:[--wm-h:25px]' : '[--wm-h:22px] md:[--wm-h:30px]'}
                      />
                    )}
                    {BRAND_DISPLAY[b.value].tagline ? <span className="text-xs leading-snug text-pretty text-muted md:text-sm">{BRAND_DISPLAY[b.value].tagline}</span> : null}
                  </span>
                  <span className="text-sm font-semibold text-ink-2 tabular-nums">
                    {counts?.[b.value] ?? 0} {counts?.[b.value] === 1 ? 'product' : 'products'}
                  </span>
                </Link>
              ))}
              {showPromoCard ? (
                <Link
                  href="/dealer/catalogue?brand=promotions"
                  className={cn(
                    'press flex min-h-32 min-w-0 flex-col justify-between gap-4 rounded-panel border border-gold/45 bg-gold-soft/50 p-4 shadow-contact hover:border-gold/70 sm:p-5',
                    portalBrands.length === 2 && 'col-span-2 sm:col-span-1',
                  )}
                >
                  <span className="flex min-w-0 flex-col gap-2">
                    <span className="font-display text-[22px] leading-none text-ink min-[390px]:text-[26px] md:text-[30px]">{viewer.promoTitle}</span>
                    <span className="text-xs leading-snug text-pretty text-gold-ink md:text-sm">Limited-stock clearance pieces</span>
                  </span>
                  <span className="text-sm font-semibold text-ink-2 tabular-nums">
                    {viewer.promoCount} {viewer.promoCount === 1 ? 'model' : 'models'}
                  </span>
                </Link>
              ) : null}
            </nav>
          ) : null}

          {categories.length ? (
            <nav aria-label="Categories">
              {/* The fading edge (and the arrows for a mouse) say there is more to scroll to. */}
              <ScrollRail as="div" className="-mx-4 flex scroll-px-4 gap-2 px-4 py-1 md:-mx-8 md:scroll-px-8 md:px-8">
                {[{ label: 'All', href: '/dealer/catalogue' }, ...categories.map((c) => ({ label: c, href: `/dealer/catalogue?cat=${encodeURIComponent(c)}` }))].map((c) => (
                  <Link key={c.href} href={c.href} className="press-sm inline-flex min-h-11 shrink-0 items-center rounded-full border border-line bg-surface px-4 text-sm font-medium whitespace-nowrap hover:border-line-strong">
                    {c.label}
                  </Link>
                ))}
              </ScrollRail>
            </nav>
          ) : null}
        </div>
      ) : null}

      <section aria-labelledby="new-h" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h2 id="new-h" className="font-display text-2xl leading-[1.1]">
            New arrivals
          </h2>
          {cards.length ? (
            <Link href="/dealer/catalogue" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-primary">
              View all
            </Link>
          ) : null}
        </div>
        {cards.length ? (
          // The rail scrolls inside itself, edge to edge; the page never scrolls sideways.
          <ScrollRail className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 px-4 pt-1 pb-4 md:-mx-8 md:scroll-px-8 md:gap-4 md:px-8">
            {cards.map((card, i) => (
              <li key={card.id} className="w-[44vw] max-w-56 shrink-0 snap-start sm:w-52 lg:w-56">
                <DealerProductCard card={card} eager={i < 3} virtualize={false} showBrand={brands.length > 1} />
              </li>
            ))}
          </ScrollRail>
        ) : (
          <p className="text-sm text-muted">Your collection is being prepared. Please contact your INDFURN salesperson.</p>
        )}
      </section>

      <HomeActions openComplaints={complaints ? (complaints.count ?? 0) : null} arrivalIds={cards.map((c) => c.id)} />

      {salesperson || ownerName ? (
        <section aria-labelledby="contact-h" className="flex flex-col gap-4 rounded-panel border border-line bg-surface p-5 shadow-contact md:flex-row md:items-center md:justify-between md:p-6">
          <div className="min-w-0">
            <h2 id="contact-h" className="text-xs font-semibold text-muted">
              Your INDFURN contact
            </h2>
            {salesperson ? (
              <>
                <p className="mt-1.5 font-display text-[28px] leading-[1.1] break-words">{salesperson.name}</p>
                <p className="text-sm text-muted">INDFURN salesperson</p>
              </>
            ) : (
              <p className="mt-1.5 text-sm text-muted">Your INDFURN salesperson has not been assigned yet.</p>
            )}
            {ownerName ? (
              <p className="mt-2 text-sm text-pretty break-words text-ink-2">
                Your enquiries are sent to your firm owner, <span className="font-semibold">{ownerName}</span>.
              </p>
            ) : null}
          </div>
          {phone ? (
            <div className="grid grid-cols-2 gap-2 md:flex md:shrink-0">
              <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className={cn(buttonVariants(), 'px-4')}>
                <Phone aria-hidden /> Call
              </a>
              <a href={whatsappLink(phone, `Hello, this is ${me.full_name} from ${org.firm} (${me.code}).`)} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: 'outline' }), 'px-4')}>
                <MessageCircle aria-hidden /> WhatsApp
              </a>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
