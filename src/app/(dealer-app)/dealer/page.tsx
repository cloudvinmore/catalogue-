import Link from 'next/link';
import { ArrowRight, MessageCircle, Phone, QrCode } from 'lucide-react';
import { DealerProductCard } from '@/components/dealer/dealer-card';
import { HomeActions } from '@/components/dealer/home-actions';
import { PriceToggle } from '@/components/dealer/price-toggle';
import { DealerWatermark } from '@/components/dealer/watermark';
import { HomeHero } from '@/components/home-hero';
import { PushOptIn } from '@/components/push-opt-in';
import { brandDot } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { getSessionProfile } from '@/lib/auth/session';
import { BRAND_DISPLAY, type BrandView } from '@/lib/catalogue-shared';
import { needsPickup, type ComplaintDecision, type ComplaintStatus } from '@/lib/complaints/shared';
import { dealerBrandCounts, dealerCategories, listDealerCatalogueInStock } from '@/lib/dealer/catalogue';
import { dealerComplaintsOpen } from '@/lib/dealer/features';
import { getDealerHero } from '@/lib/dealer/hero';
import { dealerPickupTokens } from '@/lib/dealer/pickup-tokens';
import { DEALER_BRANDS } from '@/lib/dealer/shared';
import { getDealerViewer } from '@/lib/dealer/viewer';
import { whatsappLink } from '@/lib/money';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';
import { TicketNo } from '@/components/complaints/ticket-no';

/** What sits above the banner on a desktop screen (the firm's name), so the banner and its bar still end above the dock. */
const HEADROOM = 100;

const list = new Intl.ListFormat('en-GB', { style: 'long', type: 'conjunction' });
/** "VESLA", "VESLA & Wonderwud", "VESLA, Wonderwud & General". */
const brandLine = (names: string[]) => list.format(names).replace(' and ', ' & ');

type OpenComplaint = { id: string; token_no: string; status: ComplaintStatus; decision: ComplaintDecision | null };

/** The one ticket whose return pickup QR is waiting, if any. (A decision is carried by the top-bar badge, not a banner.) */
function pickupChip(open: OpenComplaint[], tokens: Map<string, string> | null): OpenComplaint | null {
  return open.find((c) => c.status === 'APPROVED' && needsPickup(c.decision) && Boolean(tokens?.has(c.id))) ?? null;
}

export default async function DealerHomePage() {
  const viewer = await getDealerViewer();
  if (!viewer) return null; // the layout says why
  const { me, org, salesperson } = viewer.context;
  const brands = DEALER_BRANDS.filter((b) => viewer.visibleBrands.includes(b.value));
  const isOwner = me.role === 'dealer_owner';
  const [supabase, complaintsOpen] = await Promise.all([createClient(), dealerComplaintsOpen()]);

  const [hero, cards, categories, counts, complaints, pickupTokens, firmOwner, profile] = await Promise.all([
    getDealerHero(viewer),
    listDealerCatalogueInStock(viewer, { limit: 10 }),
    dealerCategories(),
    brands.length > 1 ? dealerBrandCounts(brands.map((b) => b.value)) : null,
    complaintsOpen ? supabase.from('dealer_complaints').select('id, token_no, status, decision', { count: 'exact' }).not('status', 'in', '(CLOSED,REJECTED)').order('created_at', { ascending: false }).limit(100) : null,
    complaintsOpen ? dealerPickupTokens() : null,
    // A team login sends its cart to the firm's owner. Row security limits this to its own firm; the name only.
    isOwner ? null : supabase.from('profiles').select('full_name').eq('role', 'dealer_owner').eq('is_active', true).limit(1).maybeSingle(),
    getSessionProfile(),
  ]);
  const chip = complaintsOpen ? pickupChip((complaints?.data ?? []) as OpenComplaint[], pickupTokens) : null;

  const portalBrands = brands.length > 1 ? brands.filter((b) => (counts?.[b.value] ?? 0) > 0) : [];
  const view: BrandView = brands.length === 1 ? brands[0].value : 'BOTH';
  const twoBrands = brands.length === 2 ? brandLine(brands.map((b) => b.label)) : undefined;
  const ownerName = (firmOwner?.data as { full_name: string | null } | null | undefined)?.full_name ?? null;
  const phone = salesperson?.phone ?? null;

  return (
    <div className="-mx-4 flex flex-col gap-8 overflow-x-clip px-4 md:-mx-8 md:gap-10 md:px-8">
      <DealerWatermark viewer={viewer} />

      {/* On a phone the price switch shares the partner line, so a long firm name keeps the full width. */}
      <header className="reveal -mb-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 md:-mb-4">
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
        <h1 className="col-span-2 min-w-0 font-display text-[30px] leading-[1.08] font-medium tracking-[-0.01em] text-balance break-words md:col-span-1 md:col-start-1 md:text-[42px]">{org.firm}</h1>
      </header>

      {chip ? (
        <Link href={`/dealer/complaints/${chip.id}`} className="press -mt-2 flex min-h-11 items-center gap-2 self-start rounded-full border border-primary/40 bg-surface px-4 text-sm font-semibold md:-mt-4">
          <QrCode className="size-4 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 truncate">
            <TicketNo no={chip.token_no} className="tabular-nums" /> · Pickup QR ready
          </span>
        </Link>
      ) : null}

      {profile && complaintsOpen ? <PushOptIn userId={profile.id} note="Your phone tells you as soon as INDFURN decides on a complaint." /> : null}

      <HomeHero view={view} title={twoBrands} slides={hero.slides} delayMs={hero.delayMs} headroom={HEADROOM} headingAs="h2" ctaHref="/dealer/catalogue" ctaLabel={twoBrands ? `Open the ${twoBrands} catalogue` : undefined} />

      {portalBrands.length > 1 || categories.length ? (
        <div className="flex flex-col gap-3">
          {portalBrands.length > 1 ? (
            <nav aria-label="Your brands" className={cn('grid grid-cols-2 gap-3', portalBrands.length === 3 && 'sm:grid-cols-3')}>
              {portalBrands.map((b) => (
                <Link
                  key={b.value}
                  href={`/dealer/catalogue?brand=${b.value}`}
                  className="press flex min-h-32 min-w-0 flex-col justify-between gap-4 rounded-panel border border-line bg-surface p-4 shadow-contact hover:border-line-strong sm:p-5 [&:nth-child(3)]:col-span-2 sm:[&:nth-child(3)]:col-span-1"
                >
                  <span className="flex flex-col gap-1">
                    <span className="flex items-center gap-2">
                      <span className={cn('size-2 shrink-0 rounded-full', brandDot[b.value])} aria-hidden />
                      <span className="min-w-0 font-display text-[22px] leading-none font-medium break-words min-[390px]:text-[26px] md:text-[32px]" translate="no">
                        {b.label}
                      </span>
                    </span>
                    {BRAND_DISPLAY[b.value].tagline ? <span className="text-xs leading-snug text-pretty text-muted md:text-sm">{BRAND_DISPLAY[b.value].tagline}</span> : null}
                  </span>
                  <span className="flex items-center justify-between gap-2 text-sm font-semibold text-ink-2 tabular-nums">
                    {counts?.[b.value] ?? 0} {counts?.[b.value] === 1 ? 'design' : 'designs'}
                    <ArrowRight className="size-4 shrink-0" aria-hidden />
                  </span>
                </Link>
              ))}
            </nav>
          ) : null}

          {categories.length ? (
            <nav aria-label="Categories" className="-mx-4 flex scroll-px-4 gap-2 overflow-x-auto px-4 py-1 no-scrollbar md:-mx-8 md:scroll-px-8 md:px-8">
              {[{ label: 'All', href: '/dealer/catalogue' }, ...categories.map((c) => ({ label: c, href: `/dealer/catalogue?cat=${encodeURIComponent(c)}` }))].map((c) => (
                <Link key={c.href} href={c.href} className="press-sm inline-flex min-h-11 shrink-0 items-center rounded-full border border-line bg-surface px-4 text-sm font-medium whitespace-nowrap hover:border-line-strong">
                  {c.label}
                </Link>
              ))}
            </nav>
          ) : null}
        </div>
      ) : null}

      <section aria-labelledby="new-h" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h2 id="new-h" className="font-display text-2xl font-bold tracking-[-0.02em]">
            New arrivals
          </h2>
          {cards.length ? (
            <Link href="/dealer/catalogue" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-primary">
              View all <ArrowRight className="size-4" aria-hidden />
            </Link>
          ) : null}
        </div>
        {cards.length ? (
          // The rail scrolls inside itself, edge to edge; the page never scrolls sideways. A mouse keeps its scrollbar.
          <ul className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pt-1 pb-4 pointer-coarse:no-scrollbar md:-mx-8 md:scroll-px-8 md:gap-4 md:px-8">
            {cards.map((card, i) => (
              <li key={card.id} className="w-[44vw] max-w-56 shrink-0 snap-start sm:w-52 lg:w-56">
                <DealerProductCard card={card} eager={i < 3} virtualize={false} showBrand={brands.length > 1} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No products are open to your firm yet. Your salesperson can tell you when they are.</p>
        )}
      </section>

      <HomeActions openComplaints={complaintsOpen ? (complaints?.count ?? 0) : null} arrivalIds={cards.map((c) => c.id)} />

      {salesperson || ownerName ? (
        <section aria-labelledby="contact-h" className="flex flex-col gap-4 rounded-panel border border-line bg-surface p-5 shadow-contact md:flex-row md:items-center md:justify-between md:p-6">
          <div className="min-w-0">
            <h2 id="contact-h" className="text-xs font-semibold text-muted">
              Your INDFURN contact
            </h2>
            {salesperson ? (
              <>
                <p className="mt-1.5 font-display text-[28px] leading-tight font-medium break-words">{salesperson.name}</p>
                <p className="text-sm text-muted">INDFURN salesperson</p>
              </>
            ) : (
              <p className="mt-1.5 text-sm text-muted">No salesperson is assigned to your firm yet.</p>
            )}
            {ownerName ? (
              <p className="mt-2 text-sm text-pretty break-words text-ink-2">
                Carts you send go to your firm’s owner, <span className="font-semibold">{ownerName}</span>.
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
