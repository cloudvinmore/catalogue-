import Link from '@/components/app-link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { Store, Boxes, ClipboardList, Contact, MonitorPlay, ScanLine, ShieldAlert, MessageSquareWarning, PackageCheck, UserPlus, UsersRound } from 'lucide-react';
import { can, type Capability } from '@/lib/auth/roles';
import { canAccess, getHomeRouteForUser, getStartScreenForUser, isDigitalMarketing, isGraphics, isOpsStaff, PERMISSION_LABEL, PERMISSIONS, type Permission } from '@/lib/auth/permissions';
import { getPendingCounts } from '@/lib/pending';
import { NO_PENDING } from '@/lib/pending-shared';
import { buttonVariants } from '@/components/ui/button';
import { getBrandView, getCategoryChips, getHeroBannerSlides, getViewer, listCatalogueInStock, type Viewer } from '@/lib/catalogue';
import { categoryHref, type BrandView } from '@/lib/catalogue-shared';
import { getCustomerBarFacts, listHandedVisits } from '@/lib/customers';
import { getDailyPulse } from '@/lib/pulse';
import { HandedVisits } from '@/components/handed-visits';
import { canOpen, navPlacement, searchRights, shortcutClass } from '@/lib/nav';
import { HomeHero } from '@/components/home-hero';
import { TodayStrip, TodayStripSkeleton, todayPermissions } from '@/components/today-strip';
import { UnifiedSearchField } from '@/components/unified-search';
import { cn } from '@/lib/utils';
import { BrandPanel } from './brand-panel';
import { DailyPulseStrip } from './daily-pulse';
import { HomeActions, type ActiveCustomerCard } from './home-actions';
import { GraphicsCards, PendingBanner } from './pending-home';
import { RecentStrip } from './recent-strip';
import { PulseSkeleton, RecentSkeleton } from './home-skeletons';

export const dynamic = 'force-dynamic';

type Action = { href: string; label: string; icon: typeof Boxes; cap: Capability; className?: string };

const tools: Action[] = [
  { href: '/customers/new', label: 'Add customer', icon: UserPlus, cap: 'customers' },
  { href: '/scan', label: 'Scan QR', icon: ScanLine, cap: 'scan' },
  { href: '/orders', label: 'Quotations', icon: ClipboardList, cap: 'orders' },
  { href: '/customers', label: 'Customers', icon: Contact, cap: 'customers' },
  { href: '/team', label: 'My team', icon: UsersRound, cap: 'team' },
  { href: '/complaints', label: 'Dealer complaints', icon: MessageSquareWarning, cap: 'complaints' },
  { href: '/pickup', label: 'Scan a return pickup', icon: PackageCheck, cap: 'pickup' },
];

const dealers: Action = { href: '/admin/dealers', label: 'Dealers', icon: Store, cap: 'dealers' };

const GREETING = 'font-display text-[26px] leading-tight font-medium tracking-[-0.01em] text-balance break-words text-ink sm:text-[32px]';

function greeting(): string {
  const hour = Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date())) % 24;
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

/**
 * New in-stock products for the Home strip. All brands, so a new piece is never hidden by the remembered brand; an open customer
 * visit keeps the catalogue chosen for it. Fully out-of-stock products are excluded (partial-OOS stay); prices follow the viewer.
 */
async function latestStock(viewer: Viewer) {
  const view: BrandView = viewer.customer ? await getBrandView() : 'BOTH';
  const cards = await listCatalogueInStock(viewer, { view, limit: 8, sort: 'newest' });
  return { cards, view };
}

/*
 * The slower cards, each read on its own and streamed in under its own <Suspense>: the greeting, hero and Pending banner
 * never wait for the slowest of them.
 */
async function RecentSection({ viewer }: { viewer: Viewer }) {
  return <RecentStrip {...await latestStock(viewer)} title="New arrivals" />;
}

async function HandedSection({ userId, activeVisitId }: { userId: string; activeVisitId?: string }) {
  return <HandedVisits visits={await listHandedVisits(userId, activeVisitId)} />;
}

async function PulseSection({ viewer }: { viewer: Viewer }) {
  const pulse = await getDailyPulse(viewer);
  return pulse ? <DailyPulseStrip pulse={pulse} /> : null;
}

function ToolPill({ action }: { action: Action }) {
  const Icon = action.icon;
  return (
    <Link
      href={action.href}
      className={cn('press inline-flex h-11 items-center gap-2 rounded-full border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-tint', action.className)}
    >
      <Icon className="size-4 text-muted" strokeWidth={1.6} aria-hidden />
      <span>{action.label}</span>
    </Link>
  );
}

export default async function HomePage({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const [{ denied }, viewer] = await Promise.all([searchParams, getViewer()]);
  if (!viewer) redirect('/login');
  // A presented screen has no Home: it is locked to its catalogue (middleware sends it there; this is the second lock).
  if (viewer.present) redirect('/catalogue');
  const { profile } = viewer;
  // INDFURN Team's Home is their own dashboard; a refused page's note travels with them.
  if (isOpsStaff(profile)) redirect(denied ? '/ops?denied=1' : getHomeRouteForUser(profile));
  const first = profile.full_name.split(/\s+/)[0];
  const missing = PERMISSIONS.includes(denied as Permission) ? PERMISSION_LABEL[denied as Permission].label : null;
  // A refused page lands here. Name the switch, say who controls it, and offer the person's own start screen (always allowed).
  const homeRoute = getStartScreenForUser(profile);
  const deniedNote = denied ? (
    <div role="alert" className="flex flex-col gap-3 rounded-card border border-gold/40 bg-gold-soft/50 p-4 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <ShieldAlert className="mt-0.5 size-[18px] shrink-0 text-gold-ink" aria-hidden />
        <div className="min-w-0 text-sm">
          <p className="font-semibold text-ink">{missing ? `“${missing}” is switched off for your account` : 'That page is not part of your account'}</p>
          <p className="mt-0.5 text-[13px] text-ink-2">
            {missing
              ? `Your manager or the owner chooses which features each person can use. Ask them to switch on “${missing}” if you need it.`
              : 'It belongs to another team. Ask your manager if you need it.'}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 sm:shrink-0">
        {homeRoute !== '/' && canOpen(profile, homeRoute) ? (
          <Link href={homeRoute} className={buttonVariants({ size: 'sm' })}>
            Go to my start screen
          </Link>
        ) : null}
        <Link href="/" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
          Dismiss
        </Link>
      </div>
    </div>
  ) : null;
  // Shortcuts never repeat the nav: left out when the bottom bar has the page, hidden from 1024px when only the sidebar has it.
  const placed = (list: Action[]) =>
    list.flatMap((a) => {
      const cls = shortcutClass(navPlacement(profile, a.href));
      return cls === null ? [] : [{ ...a, className: cls }];
    });
  const sideOnly = (list: Action[]) => list.length > 0 && list.every((a) => a.className === 'lg:hidden');

  // What is waiting for this person (0 for anyone without a queue); started here, awaited with the hero.
  const pendingRead = can(profile, 'pending') ? getPendingCounts(profile) : Promise.resolve(NO_PENDING);
  const graphics = isGraphics(profile);
  // Waiting complaints are counted in the Bell, not on Home.

  // The catalogue-and-media lobby: price-free viewers, and Digital Marketing even with "Show MRP" on (the strip then carries
  // MRP). No customer bar, follow-ups, pulse or sales tools.
  const marketing = isDigitalMarketing(profile);
  if (marketing || (!viewer.priced && !can(profile, 'customers'))) {
    const browse = can(profile, 'catalogue');
    const view = await getBrandView();
    // Banners are photos and clips only (no product data), so the hero is the same price-free one everyone sees.
    const [waiting, categories, hero] = await Promise.all([pendingRead, browse ? getCategoryChips(view) : [], browse ? getHeroBannerSlides(view) : null]);
    const cards = placed([
      ...tools.filter((a) => can(profile, a.cap)),
      // A manager without MRP still runs dealers.
      ...(can(profile, dealers.cap) ? [dealers] : []),
      ...(browse && can(profile, 'showroom') ? [{ href: '/kiosk', label: 'Showroom Kiosk', icon: MonitorPlay, cap: 'showroom' as const }] : []),
    ]);

    return (
      <div className="flex flex-col gap-6 pb-24 lg:pb-10">
        <h1 className={GREETING}>
          {greeting()}, {first}
        </h1>

        {deniedNote}

        {browse ? <UnifiedSearchField categories={categories} /> : null}

        {hero ? <HomeHero view={view} slides={hero.slides} delayMs={hero.delayMs} headingAs="h2" /> : null}

        <PendingBanner counts={waiting} />

        {browse ? (
          <Suspense fallback={<RecentSkeleton />}>
            <RecentSection viewer={viewer} />
          </Suspense>
        ) : null}

        {graphics ? <GraphicsCards waiting={waiting.total} /> : null}

        {cards.length ? (
          <section className={cn(sideOnly(cards) && 'lg:hidden')}>
            <p className="micro mb-2.5 text-muted">Quick links</p>
            <div className="flex flex-wrap gap-2">
              {cards.map((a) => (
                <ToolPill key={a.href} action={a} />
              ))}
            </div>
          </section>
        ) : null}

        {browse ? (
          <section>
            <p className="micro mb-2.5 text-muted">Categories</p>
            {categories.length ? (
              <div className="flex flex-wrap gap-2">
                {categories.map((c) => (
                  <Link
                    key={c.category}
                    href={categoryHref(c.category)}
                    className="press inline-flex h-11 items-center rounded-full border border-line bg-surface px-4 text-[13px] font-medium text-ink-2 hover:bg-tint hover:text-ink"
                  >
                    {c.category}
                  </Link>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted">No products yet. Search by name or scan a sticker.</p>
            )}
          </section>
        ) : null}

        {!browse && !cards.length ? <p className="text-muted">Nothing is switched on for your account yet. Ask your manager.</p> : null}
      </div>
    );
  }

  // Staff Home (docs/MINIMAL_UI_PLAN.md 1C): greeting, search, today, three actions, the brands, what is new. One order at every
  // width; admin pages live on Settings and the Admin hub, anything waiting is in the Bell.
  const browse = can(profile, 'catalogue');
  const canCustomers = can(profile, 'customers');
  const rights = searchRights(profile);
  const customer = viewer.customer;
  // With nobody in session every brand is on show; a visit locks Home to its own catalogue.
  const view: BrandView = customer ? await getBrandView() : 'BOTH';
  const showPulse = profile.role === 'super_admin' || profile.role === 'manager';

  const [waiting, categories, hero, facts] = await Promise.all([
    graphics ? pendingRead : NO_PENDING,
    browse ? getCategoryChips(view) : [],
    browse ? getHeroBannerSlides(view) : null,
    customer ? getCustomerBarFacts(customer.customerId) : null,
  ]);
  const active: ActiveCustomerCard | null = customer
    ? { customerId: customer.customerId, full_name: customer.full_name, business_name: customer.business_name, segment: customer.segment, visitCount: facts?.visitCount ?? 0 }
    : null;
  const today = todayPermissions(profile);
  const hasToday = today.followups || today.drafts || today.complaints;
  const actions = {
    addCustomer: canCustomers,
    newQuote: canCustomers && canAccess(profile, 'create_orders'),
    present: browse && can(profile, 'showroom'),
  };
  const hasActions = Boolean(active) || actions.addCustomer || actions.newQuote || actions.present;

  return (
    <div className="flex flex-col gap-5 pb-24 lg:gap-7 lg:pb-10">
      <div className="flex flex-col gap-4 xl:grid xl:grid-cols-[minmax(0,1fr)_minmax(0,34rem)] xl:items-start xl:gap-x-8">
        <h1 className={cn(GREETING, 'xl:flex xl:min-h-12 xl:items-center')}>
          {greeting()}, {first}
        </h1>
        {canCustomers ? (
          <div className="empty:hidden xl:order-2 xl:col-span-2">
            <Suspense fallback={null}>
              <HandedSection userId={profile.id} activeVisitId={customer?.visitId} />
            </Suspense>
          </div>
        ) : null}
        {browse ? (
          <div className="min-w-0 xl:order-1">
            <UnifiedSearchField categories={categories} customers={rights} />
          </div>
        ) : null}
      </div>

      {deniedNote}

      {hasToday || hasActions ? (
        <div className={cn('grid gap-3', hasToday && hasActions && (active ? 'xl:grid-cols-3' : 'md:grid-cols-[3fr_2fr] xl:grid-cols-[2fr_1fr]'), active && 'xl:[&>:first-child]:col-span-2')}>
          {hasToday ? (
            <Suspense fallback={<TodayStripSkeleton />}>
              <TodayStrip show={today} />
            </Suspense>
          ) : null}
          {hasActions ? (
            <HomeActions
              active={active}
              {...actions}
              canPresentPrices={canAccess(profile, 'view_mrp')}
              pool={view}
              canOpenCustomers={canOpen(profile, '/customers')}
            />
          ) : null}
        </div>
      ) : null}

      {hero ? <BrandPanel view={view} slides={hero.slides} delayMs={hero.delayMs} lockedTo={customer ? customer.business_name || customer.full_name : null} /> : null}

      {browse ? (
        <Suspense fallback={<RecentSkeleton />}>
          <RecentSection viewer={viewer} />
        </Suspense>
      ) : null}

      {showPulse ? (
        <Suspense fallback={<PulseSkeleton />}>
          <PulseSection viewer={viewer} />
        </Suspense>
      ) : null}

      {graphics ? <GraphicsCards waiting={waiting.total} /> : null}

      {!browse && !hasToday && !hasActions ? <p className="text-muted">Nothing is switched on for your account yet. Ask your manager.</p> : null}
    </div>
  );
}
