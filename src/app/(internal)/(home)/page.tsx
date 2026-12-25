import Link from '@/components/app-link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { ClipboardList, Contact, MessageSquareWarning, Package, PackageCheck, ScanLine, ShieldAlert, Store, UserPlus, UsersRound } from 'lucide-react';
import { can, type Capability } from '@/lib/auth/roles';
import { canAccess, getHomeRouteForUser, getStartScreenForUser, isDigitalMarketing, isGraphics, isOpsStaff, PERMISSION_LABEL, PERMISSIONS, type Permission } from '@/lib/auth/permissions';
import { getPendingCounts } from '@/lib/pending';
import { buttonVariants } from '@/components/ui/button';
import { getBrandView, getCategoryChips, getHeroBannerSlides, getViewer, listCatalogueInStock, type HeroSlide, type Viewer } from '@/lib/catalogue';
import { getPromoCatalogueState } from '@/lib/promo';
import { presentHomePath } from '@/lib/present-shared';
import { categoryHref, type BrandView } from '@/lib/catalogue-shared';
import { getCustomerBarFacts, listHandedVisits } from '@/lib/customers';
import { getDailyPulse } from '@/lib/pulse';
import { HandedVisits } from '@/components/handed-visits';
import { canOpen, navPlacement, searchRights, shortcutClass } from '@/lib/nav';
import { HomeHero } from '@/components/home-hero';
import { SlideshowSetupButton } from '@/components/present-dialog';
import { TodayStrip, TodayStripSkeleton, todayPermissions } from '@/components/today-strip';
import { UnifiedSearchField } from '@/components/unified-search';
import { cn } from '@/lib/utils';
import { BrandPanel } from './brand-panel';
import { DailyPulseStrip } from './daily-pulse';
import { HomeActions, type ActiveCustomerCard } from './home-actions';
import { OwnerMorning, OwnerMorningSkeleton } from './owner-morning';
import { MediaWork } from './pending-home';
import { openDraftSummary } from '@/lib/orders';
import { RecentStrip } from './recent-strip';
import { PulseSkeleton, RecentSkeleton } from './home-skeletons';

export const dynamic = 'force-dynamic';

type Action = { href: string; label: string; icon: typeof Package; cap: Capability; className?: string };

const tools: Action[] = [
  { href: '/customers/new', label: 'Add customer', icon: UserPlus, cap: 'customers' },
  { href: '/scan', label: 'Scan QR', icon: ScanLine, cap: 'scan' },
  { href: '/orders', label: 'Quotations', icon: ClipboardList, cap: 'orders' },
  { href: '/customers', label: 'Customers', icon: Contact, cap: 'customers' },
  { href: '/team', label: 'My team', icon: UsersRound, cap: 'team' },
  { href: '/complaints', label: 'Dealer complaints', icon: MessageSquareWarning, cap: 'complaints' },
  { href: '/pickup', label: 'Return pickups', icon: PackageCheck, cap: 'pickup' },
];

const dealers: Action = { href: '/admin/dealers', label: 'Dealers', icon: Store, cap: 'dealers' };

const GREETING = 'font-display text-[25px] leading-[1.15] text-balance break-words text-ink lg:text-[40px]';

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

async function RecentSection({ viewer }: { viewer: Viewer }) {
  return <RecentStrip {...await latestStock(viewer)} title="New arrivals" showCode={!viewer.priced} />;
}

async function HandedSection({ userId, activeVisitId }: { userId: string; activeVisitId?: string }) {
  return <HandedVisits visits={await listHandedVisits(userId, activeVisitId)} />;
}

async function PulseSection({ viewer }: { viewer: Viewer }) {
  const pulse = await getDailyPulse(viewer);
  return pulse ? <DailyPulseStrip pulse={pulse} owner={viewer.profile.role === 'super_admin'} /> : null;
}

async function MediaWorkSection({ profile, alwaysShow }: { profile: Viewer['profile']; alwaysShow: boolean }) {
  const waiting = await getPendingCounts(profile);
  return alwaysShow || waiting.total ? <MediaWork counts={waiting} /> : null;
}

function ToolPill({ action }: { action: Action }) {
  const Icon = action.icon;
  return (
    <Link
      href={action.href}
      className={cn('press inline-flex h-11 items-center gap-2 rounded-full border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-tint', action.className)}
    >
      <Icon className="size-4 text-muted" aria-hidden />
      <span>{action.label}</span>
    </Link>
  );
}

export default async function HomePage({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const [{ denied }, viewer] = await Promise.all([searchParams, getViewer()]);
  if (!viewer) redirect('/login');
  if (viewer.present) redirect(presentHomePath(viewer.present.brand));
  const { profile } = viewer;
  if (isOpsStaff(profile)) redirect(denied ? '/ops?denied=1' : getHomeRouteForUser(profile));
  const first = profile.full_name.split(/\s+/)[0];
  const missing = PERMISSIONS.includes(denied as Permission) ? PERMISSION_LABEL[denied as Permission].label : null;
  const homeRoute = getStartScreenForUser(profile);
  const deniedNote = denied ? (
    <div role="alert" className="flex flex-col gap-3 rounded-card border border-gold/40 bg-gold-soft/50 p-4 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <ShieldAlert className="mt-0.5 size-[18px] shrink-0 text-gold-ink" aria-hidden />
        <div className="min-w-0 text-sm">
          <p className="font-semibold text-ink">{missing ? `“${missing}” is not enabled for your account` : 'This page is not available to your account'}</p>
          <p className="mt-0.5 text-[13px] text-ink-2">Contact your manager if you require access.</p>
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

  const placed = (list: Action[]) =>
    list.flatMap((a) => {
      const cls = shortcutClass(navPlacement(profile, a.href));
      return cls === null ? [] : [{ ...a, className: cls }];
    });
  const sideOnly = (list: Action[]) => list.length > 0 && list.every((a) => a.className === 'lg:hidden');

  const canPending = can(profile, 'pending');
  const graphics = isGraphics(profile);

  // Price-free and Digital Marketing lobby: unified greeting + search surface panel, then standard wide-screen HomeHero footer bar untouched.
  const marketing = isDigitalMarketing(profile);
  if (marketing || (!viewer.priced && !can(profile, 'customers'))) {
    const browse = can(profile, 'catalogue');
    const view = await getBrandView();
    const [categories, hero] = await Promise.all([browse ? getCategoryChips(view) : [], browse ? getHeroBannerSlides(view) : null]);
    const showSlideshowShortcut = browse && can(profile, 'showroom');
    const cards = placed([
      ...tools.filter((a) => can(profile, a.cap)),
      ...(can(profile, dealers.cap) ? [dealers] : []),
    ]);

    return (
      <div className="flex flex-col gap-6 pb-24 lg:pb-10">
        <section className="rounded-panel border border-line bg-surface shadow-contact">
          <div className={cn('flex flex-col', browse && 'xl:grid xl:grid-cols-2 xl:divide-x xl:divide-line')}>
            <div className="flex items-center px-5 py-4 sm:px-6 sm:py-5 xl:px-7 xl:py-6">
              <h1 className={GREETING}>
                {greeting()}, {first}
              </h1>
            </div>
            {browse ? (
              <div className="flex min-w-0 items-center border-t border-line px-4 py-2.5 sm:px-6 sm:py-3.5 xl:border-t-0 xl:px-7 xl:py-5">
                <div className="min-w-0 flex-1">
                  <UnifiedSearchField categories={categories} />
                </div>
              </div>
            ) : null}
          </div>
        </section>

        {deniedNote}

        {graphics || canPending ? (
          <Suspense fallback={null}>
            <MediaWorkSection profile={profile} alwaysShow={graphics} />
          </Suspense>
        ) : null}

        {hero ? <HomeHero view={view} slides={hero.slides} delayMs={hero.delayMs} headingAs="h2" /> : null}

        {browse ? (
          <Suspense fallback={<RecentSkeleton />}>
            <RecentSection viewer={viewer} />
          </Suspense>
        ) : null}

        {cards.length || showSlideshowShortcut ? (
          <section className={cn(!showSlideshowShortcut && sideOnly(cards) && 'lg:hidden')}>
            <h2 className="mb-2.5 text-[15px] font-semibold text-ink">Shortcuts</h2>
            <div className="flex flex-wrap gap-2">
              {cards.map((a) => (
                <ToolPill key={a.href} action={a} />
              ))}
              {showSlideshowShortcut ? <SlideshowSetupButton /> : null}
            </div>
          </section>
        ) : null}

        {browse ? (
          <section>
            <h2 className="mb-2.5 text-[15px] font-semibold text-ink">Categories</h2>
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

        {!browse && !cards.length ? <p className="text-muted">No features are enabled for your account. Contact your manager.</p> : null}
      </div>
    );
  }

  // Staff Home (Batch 5): ONE refined surface panel (greeting, search, compact Today hairline strip), primary actions cleanly
  // beneath (two balanced columns inside the panel from 1280px up), then one banner at a time and New arrivals.
  const browse = can(profile, 'catalogue');
  const canCustomers = can(profile, 'customers');
  const rights = searchRights(profile);
  const customer = viewer.customer;
  const view: BrandView = customer ? await getBrandView() : 'BOTH';
  const owner = profile.role === 'super_admin';
  const showPulse = profile.role === 'super_admin' || profile.role === 'manager';

  const [categories, heroData, facts, draft, promoState] = await Promise.all([
    browse ? getCategoryChips(view) : [],
    // Load only the initially visible collection's hero slides; BrandPanel fetches other pools on demand when tapped.
    browse
      ? getHeroBannerSlides(view).then((res) => ({ delayMs: res.delayMs, slidesByView: { [view]: res.slides } as Partial<Record<BrandView, HeroSlide[]>> }))
      : null,
    customer ? getCustomerBarFacts(customer.customerId) : null,
    customer && canAccess(profile, 'create_orders') ? openDraftSummary(customer.customerId) : null,
    browse ? getPromoCatalogueState() : null,
  ]);
  const active: ActiveCustomerCard | null = customer
    ? { customerId: customer.customerId, full_name: customer.full_name, business_name: customer.business_name, segment: customer.segment, visitCount: facts?.visitCount ?? 0, draft }
    : null;
  const today = todayPermissions(profile);
  const hasToday = today.followups || today.drafts || today.complaints;
  const actions = {
    addCustomer: canCustomers,
    newQuote: canCustomers && canAccess(profile, 'create_orders'),
    present: browse && can(profile, 'showroom'),
  };
  const hasActions = Boolean(active) || actions.addCustomer || actions.newQuote;

  return (
    <div className="flex flex-col gap-3 pb-24 sm:gap-5 lg:gap-7 lg:pb-10">
      <section className="rounded-panel border border-line bg-surface shadow-contact">
        <div className={cn('flex flex-col', browse && 'xl:grid xl:grid-cols-2 xl:divide-x xl:divide-line')}>
          <div className="flex items-center px-5 py-2.5 sm:px-6 sm:py-5 xl:px-7 xl:py-6">
            <h1 className={GREETING}>
              {greeting()}, {first}
            </h1>
          </div>
          {browse ? (
            <div className="flex min-w-0 items-center border-t border-line px-4 py-2.5 sm:px-6 sm:py-3.5 xl:border-t-0 xl:px-7 xl:py-5">
              <div className="min-w-0 flex-1">
                <UnifiedSearchField categories={categories} customers={rights} />
              </div>
            </div>
          ) : null}
        </div>
        {owner ? (
          <div className="border-t border-line">
            <Suspense fallback={<OwnerMorningSkeleton />}>
              <OwnerMorning viewer={viewer} />
            </Suspense>
          </div>
        ) : hasToday ? (
          <div className="border-t border-line">
            <Suspense fallback={<TodayStripSkeleton />}>
              <TodayStrip show={today} />
            </Suspense>
          </div>
        ) : null}
      </section>

      {deniedNote}

      {canCustomers ? (
        <div className="empty:hidden">
          <Suspense fallback={null}>
            <HandedSection userId={profile.id} activeVisitId={customer?.visitId} />
          </Suspense>
        </div>
      ) : null}

      {graphics ? (
        <Suspense fallback={null}>
          <MediaWorkSection profile={profile} alwaysShow />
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

      {heroData ? (
        <BrandPanel
          initialView={view}
          slidesByView={heroData.slidesByView}
          delayMs={heroData.delayMs}
          locked={customer !== null}
          showPromo={Boolean(promoState?.live && promoState.count > 0)}
          promoTitle={promoState?.settings.title}
        />
      ) : null}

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

      {!browse && !hasToday && !hasActions ? <p className="text-muted">No features are enabled for your account. Contact your manager.</p> : null}
    </div>
  );
}
