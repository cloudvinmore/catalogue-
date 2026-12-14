import Link from '@/components/app-link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { Store, ArrowRight, Boxes, ClipboardList, Contact, ArrowRightFromLine, FileUp, IdCard, ImageIcon, Inbox, MonitorPlay, QrCode, ScanLine, Settings, ShieldAlert, Smartphone, MessageSquareWarning, PackageCheck, Trophy, UserPlus, Users, UsersRound } from 'lucide-react';
import { can, type Capability } from '@/lib/auth/roles';
import { canAccess, canApproveDealers, getStartScreenForUser, isDigitalMarketing, isGraphics, ownDealersOnly, PERMISSION_LABEL, PERMISSIONS, type Permission } from '@/lib/auth/permissions';
import { getPendingCounts } from '@/lib/pending';
import { NO_PENDING } from '@/lib/pending-shared';
import { buttonVariants } from '@/components/ui/button';
import { brandSwitchAllowed, getBrandView, getCategoryChips, getHeroBannerSlides, getViewer, listCatalogue, type HeroSlide, type Viewer } from '@/lib/catalogue';
import { BRAND_SWITCH_ITEMS, BRAND_VIEW_LABEL, categoryHref, type BrandView } from '@/lib/catalogue-shared';
import { BrandLockBadge } from '@/components/brand-lock-badge';
import { BrandSwitcher } from '@/components/brand-switcher';
import { getCustomerBarFacts, listHandedVisits } from '@/lib/customers';
import { listTodayFollowups } from '@/lib/followups';
import { getDailyPulse } from '@/lib/pulse';
import { HandedVisits } from '@/components/handed-visits';
import { ComplaintAlertCard, complaintAlert } from '@/components/complaints/alert-card';
import { PushOptIn } from '@/components/push-opt-in';
import { listComplaintQueue } from '@/lib/complaints/queue';
import { canOpen, navPlacement, shortcutClass } from '@/lib/nav';
import { ROLE_LABEL } from '@/lib/types';
import { HomeCustomerBar, type ActiveBarCustomer } from '@/components/home-customer-bar';
import { Avatar } from '@/components/avatar';
import { HomeHero } from '@/components/home-hero';
import { cn } from '@/lib/utils';
import { DailyPulseStrip } from './daily-pulse';
import { BlockedSignInsBanner, GraphicsCards, PendingBanner } from './pending-home';
import { countBlockedSignInsToday } from '@/lib/device/owner-reads';
import { RecentStrip } from './recent-strip';
import { CustomerBarSkeleton, PulseSkeleton, RecentSkeleton } from './home-skeletons';
import { TodayFollowupsCard } from './today-followups';

export const dynamic = 'force-dynamic';

type Action = { href: string; label: string; icon: typeof Boxes; cap: Capability; className?: string };

const tools: Action[] = [
  { href: '/customers/new', label: 'Add customer', icon: UserPlus, cap: 'customers' },
  { href: '/scan', label: 'Scan QR', icon: ScanLine, cap: 'scan' },
  { href: '/orders', label: 'Orders', icon: ClipboardList, cap: 'orders' },
  { href: '/customers', label: 'Customers', icon: Contact, cap: 'customers' },
  { href: '/team', label: 'My team', icon: UsersRound, cap: 'team' },
  { href: '/complaints', label: 'Dealer complaints', icon: MessageSquareWarning, cap: 'complaints' },
  { href: '/pickup', label: 'Scan a return pickup', icon: PackageCheck, cap: 'pickup' },
];

const manage: Action[] = [
  { href: '/admin/scoreboard', label: 'Scoreboard & audit', icon: Trophy, cap: 'scoreboard' },
  { href: '/pending', label: 'Pending', icon: Inbox, cap: 'pending' },
  { href: '/admin/leads', label: 'Expo leads', icon: ArrowRightFromLine, cap: 'leads' },
  { href: '/admin/products', label: 'Products', icon: Boxes, cap: 'manageMedia' },
  { href: '/admin/products/import', label: 'Bulk import', icon: FileUp, cap: 'manageProducts' },
  { href: '/admin/products/banners', label: 'Home banners', icon: ImageIcon, cap: 'manageMedia' },
  { href: '/admin/qr-studio', label: 'QR stickers', icon: QrCode, cap: 'qrStudio' },
  { href: '/admin/employees', label: 'Staff', icon: Users, cap: 'manageEmployees' },
  { href: '/admin/staff-media', label: 'Staff photos & IDs', icon: IdCard, cap: 'staffPhotos' },
  { href: '/admin/dealers', label: 'Dealers', icon: Store, cap: 'dealers' },
  { href: '/admin/devices', label: 'Devices', icon: Smartphone, cap: 'manageSettings' },
  { href: '/admin/settings', label: 'Settings', icon: Settings, cap: 'manageSettings' },
];

/** The same rail, order and labels as the catalogue's switcher. */
function HomeBrandSwitcher({ view }: { view: BrandView }) {
  return (
    <div className="max-w-full min-w-0">
      <BrandSwitcher current={view} items={BRAND_SWITCH_ITEMS.map((b) => ({ view: b.view, label: BRAND_VIEW_LABEL[b.view], href: `/catalogue?brand=${b.view}`, dot: b.dot }))} />
    </div>
  );
}

/**
 * The hero's place on Home. From 1280px a banner hero leads the page (above the greeting, inside the same centred canvas) so that
 * it and its bar end above the floating dock; a "switched off" notice still comes first. Below 1280px the order is unchanged.
 */
function HeroSlot({ view, hero, noticeFirst }: { view: BrandView; hero: { slides: HeroSlide[]; delayMs: number }; noticeFirst: boolean }) {
  const stage = hero.slides.length > 0;
  return (
    <div className={cn(stage && !noticeFirst && 'xl:order-first')}>
      <HomeHero view={view} slides={hero.slides} delayMs={hero.delayMs} />
    </div>
  );
}

function greeting(): string {
  const hour = Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date())) % 24;
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

/**
 * New stock for the Home strip. All brands, so a new piece is never hidden by the remembered brand; an open customer visit keeps
 * the catalogue chosen for it. Prices follow the viewer exactly as in the catalogue (listCatalogue).
 */
async function latestStock(viewer: Viewer) {
  const view: BrandView = viewer.customer ? await getBrandView() : 'BOTH';
  const { cards } = await listCatalogue(viewer, { view, limit: 8, sort: 'newest' });
  return { cards, view };
}

/*
 * The slower cards, each read on its own and streamed in under its own <Suspense>: the greeting, hero and Pending banner
 * never wait for the slowest of them.
 */
async function RecentSection({ viewer }: { viewer: Viewer }) {
  return <RecentStrip {...await latestStock(viewer)} />;
}

async function HandedSection({ userId, activeVisitId }: { userId: string; activeVisitId?: string }) {
  return <HandedVisits visits={await listHandedVisits(userId, activeVisitId)} />;
}

async function PulseSection({ viewer }: { viewer: Viewer }) {
  const pulse = await getDailyPulse(viewer);
  const { profile } = viewer;
  return pulse ? (
    <DailyPulseStrip
      pulse={pulse}
      canCreateOrders={canAccess(profile, 'create_orders')}
      canOpenOrders={canOpen(profile, '/orders')}
    />
  ) : null;
}

async function BlockedSignInsSection() {
  return <BlockedSignInsBanner {...await countBlockedSignInsToday()} />;
}

async function FollowupsSection({ viewerId }: { viewerId: string }) {
  const followups = await listTodayFollowups();
  return <TodayFollowupsCard initialItems={followups.due} upcomingCount={followups.upcomingCount} viewerId={viewerId} />;
}

async function CustomerBarSection({ viewer, catalogueHref }: { viewer: Viewer; catalogueHref: string }) {
  const { profile, customer } = viewer;
  let active: ActiveBarCustomer | null = null;
  if (customer) {
    const facts = await getCustomerBarFacts(customer.customerId);
    active = {
      customerId: customer.customerId,
      full_name: customer.full_name,
      business_name: customer.business_name,
      segment: customer.segment,
      ...facts,
    };
  }
  return (
    <HomeCustomerBar
      active={active}
      catalogueHref={catalogueHref}
      ordersPlacement={can(profile, 'orders') ? navPlacement(profile, '/orders') : 'none'}
      canOpenCustomers={canOpen(profile, '/customers')}
      canOpenOrders={canOpen(profile, '/orders')}
      canCreateOrders={canAccess(profile, 'create_orders')}
    />
  );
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
  const first = profile.full_name.split(/\s+/)[0];
  const roleSubtitle = profile.designation ?? ROLE_LABEL[profile.role];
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
  // Open dealer complaints for the big card at the top (nothing is read for anyone without complaint work).
  const complaintsUser = can(profile, 'complaints');
  const complaintsRead = complaintsUser ? listComplaintQueue('action') : Promise.resolve(null);
  // The hero leads the page from 1280px (xl:order-first), so the card takes the same order and, coming first here, stays above it.
  const alertCard = (rows: Awaited<typeof complaintsRead>) => {
    const alert = complaintAlert(rows, canApproveDealers(profile));
    return alert ? <ComplaintAlertCard alert={alert} className={denied ? undefined : 'xl:order-first'} /> : null;
  };
  const pushOptIn = complaintsUser ? <PushOptIn userId={profile.id} note="Your phone tells you the moment a dealer complaint needs you." /> : null;

  // The catalogue-and-media lobby: price-free viewers, and Digital Marketing even with "Show MRP" on (the strip then carries
  // MRP). No customer bar, follow-ups, pulse or sales tools.
  const marketing = isDigitalMarketing(profile);
  if (!viewer.priced || marketing) {
    const browse = can(profile, 'catalogue');
    const view = await getBrandView();
    // Banners are photos and clips only (no product data), so the hero is the same price-free one everyone sees.
    const [waiting, categories, hero, complaintRows] = await Promise.all([pendingRead, browse ? getCategoryChips(view) : [], browse ? getHeroBannerSlides(view) : null, complaintsRead]);
    const cards = placed([
      ...tools.filter((a) => can(profile, a.cap)),
      // A manager without MRP still runs dealers: this branch has no Manage section of its own.
      ...manage.filter((a) => a.cap === 'dealers' && can(profile, a.cap)),
      ...(browse && can(profile, 'showroom') ? [{ href: '/kiosk', label: 'Showroom Kiosk', icon: MonitorPlay, cap: 'showroom' as const }] : []),
    ]);

    return (
      <div className="flex flex-col gap-6 pb-24 lg:pb-10">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar name={profile.full_name} src={profile.avatarUrl} className="size-11" />
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-ink sm:text-lg">
              {greeting()}, {first}
            </h1>
            <p className="text-xs text-muted">{roleSubtitle}</p>
          </div>
        </div>

        {deniedNote}

        {alertCard(complaintRows)}

        {hero ? <HeroSlot view={view} hero={hero} noticeFirst={Boolean(denied)} /> : null}

        <PendingBanner counts={waiting} />

        {pushOptIn}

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

  // Priced showroom lobby
  const view = await getBrandView();
  const browse = can(profile, 'catalogue');
  const canCustomers = can(profile, 'customers');
  const isOwner = profile.role === 'super_admin';
  const showPulse = isOwner || profile.role === 'manager';

  const [waiting, hero, complaintRows] = await Promise.all([pendingRead, browse ? getHeroBannerSlides(view) : null, complaintsRead]);

  const catalogueHref = '/catalogue'; // an open visit's catalogue is locked to its own brand; with none, the chooser asks

  // "Add customer" sits in the customer bar below the hero, so it is not repeated in the quick links.
  const quickTools = placed(tools.filter((a) => can(profile, a.cap) && !(canCustomers && a.href === '/customers/new')));
  // A salesperson waiting dealers are on the Pending banner above; they manage nothing else here.
  const manageActions = graphics ? [] : placed(manage.filter((a) => can(profile, a.cap) && !(a.cap === 'pending' && ownDealersOnly(profile))));
  const manageTitle = manageActions.some((a) => a.cap !== 'manageProducts' && a.cap !== 'manageMedia' && a.cap !== 'qrStudio') ? 'Manage the catalogue and team' : 'Manage the catalogue';
  // The owner lands on Home too: their console is the first thing under the hero, every link one tap (never hidden by the nav).
  const ownerConsole = isOwner ? manage.filter((a) => can(profile, a.cap) && canOpen(profile, a.href)) : [];

  return (
    <div className="flex flex-col gap-6 pb-24 lg:gap-7 lg:pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar name={profile.full_name} src={profile.avatarUrl} className="size-11" />
          <div className="min-w-0">
            <p className="text-base font-semibold text-ink sm:text-lg">
              {greeting()}, {first}
            </p>
            <p className="text-xs text-muted">{roleSubtitle}</p>
          </div>
        </div>

        {browse ? (
          <div className="flex max-w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            {brandSwitchAllowed(viewer) ? (
              <HomeBrandSwitcher view={view} />
            ) : viewer.customer ? (
              <BrandLockBadge brand={view} customerName={viewer.customer.business_name || viewer.customer.full_name} />
            ) : null}
            <ToolPill action={{ href: '/kiosk', label: 'Showroom Kiosk', icon: MonitorPlay, cap: 'catalogue' }} />
          </div>
        ) : null}
      </div>

      {deniedNote}

      {alertCard(complaintRows)}

      {canCustomers ? (
        <Suspense fallback={null}>
          <HandedSection userId={profile.id} activeVisitId={viewer.customer?.visitId} />
        </Suspense>
      ) : null}

      {browse && hero ? (
        <HeroSlot view={view} hero={hero} noticeFirst={Boolean(denied)} />
      ) : (
        <h1 className="page-title">{roleSubtitle}</h1>
      )}

      <PendingBanner counts={waiting} />

      {pushOptIn}

      {isOwner ? (
        <Suspense fallback={null}>
          <BlockedSignInsSection />
        </Suspense>
      ) : null}

      {ownerConsole.length ? (
        <section aria-labelledby="console-h" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 id="console-h" className="font-display text-lg font-bold tracking-[-0.02em] text-ink">
              Admin console
            </h2>
            <Link href="/admin/employees" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-ink-2 underline-offset-4 hover:text-ink hover:underline">
              Open <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-4">
            {ownerConsole.map(({ href, label, icon: Icon }, i) => (
              <Link
                key={href}
                href={href}
                className={cn(
                  'press flex min-h-14 items-center gap-2.5 rounded-panel border px-3 text-sm font-medium',
                  i === 0 ? 'border-primary bg-primary text-on-primary hover:bg-primary-hover' : 'border-line bg-paper text-ink hover:bg-tint',
                )}
              >
                <Icon className={cn('size-4 shrink-0', i > 0 && 'text-primary')} strokeWidth={1.7} aria-hidden />
                <span className="min-w-0 leading-tight">{label}</span>
              </Link>
            ))}
          </div>
        </section>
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

      {graphics ? <GraphicsCards waiting={waiting.total} /> : null}

      {canCustomers ? (
        <Suspense fallback={<CustomerBarSkeleton />}>
          <CustomerBarSection viewer={viewer} catalogueHref={catalogueHref} />
        </Suspense>
      ) : null}

      {canCustomers ? (
        <Suspense fallback={null}>
          <FollowupsSection viewerId={profile.id} />
        </Suspense>
      ) : null}

      {quickTools.length ? (
        <section aria-labelledby="daily-h" className={cn('flex flex-col gap-3 border-t border-line pt-5', sideOnly(quickTools) && 'lg:hidden')}>
          <h2 id="daily-h" className="micro text-muted">
            Quick links
          </h2>
          <div className="flex flex-wrap gap-2">
            {quickTools.map((a) => (
              <ToolPill key={a.href} action={a} />
            ))}
          </div>
        </section>
      ) : null}

      {manageActions.length && !isOwner ? (
        <section aria-labelledby="manage-h" className={cn('flex flex-col gap-3 border-t border-line pt-5', sideOnly(manageActions) && 'lg:hidden')}>
          <h2 id="manage-h" className="font-display text-lg font-bold tracking-[-0.02em] text-ink">
            {manageTitle}
          </h2>
          <div className="flex flex-wrap gap-2">
            {manageActions.map((a) => (
              <ToolPill key={a.href} action={a} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
