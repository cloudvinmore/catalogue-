import Link from 'next/link';
import { ListChecks, MessageCircle, MessageSquareWarning, Phone } from 'lucide-react';
import { DEALER_GRID, DealerProductCard } from '@/components/dealer/dealer-card';
import { PriceToggle } from '@/components/dealer/price-toggle';
import { DealerWatermark } from '@/components/dealer/watermark';
import { buttonVariants } from '@/components/ui/button';
import { brandDot } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { BRAND_DISPLAY } from '@/lib/catalogue-shared';
import { listDealerCatalogue } from '@/lib/dealer/catalogue';
import { DEALER_BRANDS } from '@/lib/dealer/shared';
import { getDealerViewer } from '@/lib/dealer/viewer';
import { whatsappLink } from '@/lib/money';
import { cn } from '@/lib/utils';

export default async function DealerHomePage() {
  const viewer = await getDealerViewer();
  if (!viewer) return null; // the layout says why
  const { me, org, salesperson } = viewer.context;
  const phone = salesperson?.phone ?? null;
  const brands = DEALER_BRANDS.filter((b) => org.allowed_brands.includes(b.value));
  const { cards } = await listDealerCatalogue(viewer, { limit: 8 });

  return (
    <div className="flex flex-col gap-7">
      <DealerWatermark viewer={viewer} />
      <header className="reveal flex flex-col gap-4">
        <div className="min-w-0">
          <h1 className="page-title break-words">{org.firm}</h1>
          <div className="mt-1 flex items-center justify-between gap-3">
            <p className="min-w-0 text-sm break-words text-muted">Welcome, {me.full_name}</p>
            {viewer.hasPrices ? <PriceToggle hidden={viewer.hidden} /> : null}
          </div>
        </div>
        {/* Buttons never wrap their own text, so the row must: two up on a phone (the long one full width), a line from 640px. */}
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          <Link href="/dealer/enquiry" className={buttonVariants({ variant: 'outline' })}>
            <ListChecks aria-hidden /> Enquiry list
          </Link>
          <Link href="/dealer/complaints" className={buttonVariants({ variant: 'outline' })}>
            Complaints
          </Link>
          <Link href="/dealer/complaints/new" className={cn(buttonVariants({ variant: 'outline' }), 'col-span-2')}>
            <MessageSquareWarning aria-hidden /> Register a complaint
          </Link>
        </div>
      </header>

      <nav aria-label="Your brands" className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]">
        {brands.map((b) => (
          <Link key={b.value} href={`/dealer/catalogue?brand=${b.value}`} className="press flex min-h-28 flex-col justify-end gap-1 rounded-panel border border-line bg-surface p-4 shadow-contact hover:border-line-strong">
            <span className="flex items-center gap-2">
              <span className={cn('size-2 rounded-full', brandDot[b.value])} aria-hidden />
              <span className="font-display text-[28px] leading-none font-medium" translate="no">
                {b.label}
              </span>
            </span>
            {BRAND_DISPLAY[b.value].tagline ? <span className="text-sm text-pretty text-muted">{BRAND_DISPLAY[b.value].tagline}</span> : null}
          </Link>
        ))}
      </nav>

      <section aria-labelledby="recent-h" className="flex flex-col gap-4">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="recent-h" className="font-display text-2xl font-bold tracking-[-0.02em]">
            Recently added
          </h2>
          {cards.length ? (
            <Link href="/dealer/catalogue" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary">
              See all
            </Link>
          ) : null}
        </div>
        {cards.length ? (
          <div className={DEALER_GRID}>
            {cards.map((card, i) => (
              <DealerProductCard key={card.id} card={card} eager={i < 4} showBrand={brands.length > 1} traceRef={viewer.traceRef} />
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted">No products are open to your firm yet. Your salesperson can tell you when they are.</p>
        )}
      </section>

      {salesperson ? (
        <Card>
          <CardHeader>
            <CardTitle>Your INDFURN salesperson</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <p className="text-base font-semibold break-words">{salesperson.name}</p>
            {phone ? (
              <div className="flex flex-wrap gap-2">
                <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className={buttonVariants()}>
                  <Phone aria-hidden /> Call
                </a>
                <a href={whatsappLink(phone, `Hello, this is ${me.full_name} from ${org.firm} (${me.code}).`)} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline' })}>
                  <MessageCircle aria-hidden /> WhatsApp
                </a>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
