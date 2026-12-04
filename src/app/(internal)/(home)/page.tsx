import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowRight, Boxes, ClipboardList, Contact, ArrowRightFromLine, FileUp, IdCard, ImageIcon, QrCode, ScanLine, Settings, ShieldAlert, TriangleAlert, UserPlus, Users, UsersRound } from 'lucide-react';
import { can, type Capability } from '@/lib/auth/roles';
import { canAccess, getStartScreenForUser, PERMISSION_LABEL, PERMISSIONS, type Permission } from '@/lib/auth/permissions';
import { buttonVariants } from '@/components/ui/button';
import { brandSplitAllowed, getBrandView, getCategoryChips, getHeroBannerSlides, getViewer, listCatalogue } from '@/lib/catalogue';
import { BRAND_VIEW_LABEL, categoryHref, type BrandView } from '@/lib/catalogue-shared';
import { getCustomerDetail, listHandedVisits } from '@/lib/customers';
import { HandedVisits } from '@/components/handed-visits';
import { canOpen, navPlacement, shortcutClass } from '@/lib/nav';
import { ROLE_LABEL } from '@/lib/types';
import { HomeCustomerBar, type ActiveBarCustomer } from '@/components/home-customer-bar';
import { Avatar } from '@/components/avatar';
import { HomeHero } from '@/components/home-hero';
import { ProductCard } from '@/components/product-card';
import { cn } from '@/lib/utils';

type Action = { href: string; label: string; icon: typeof Boxes; cap: Capability; className?: string };

const tools: Action[] = [
  { href: '/customers/new', label: 'New customer visit', icon: UserPlus, cap: 'customers' },
  { href: '/scan', label: 'Scan QR', icon: ScanLine, cap: 'scan' },
  { href: '/orders', label: 'Orders', icon: ClipboardList, cap: 'orders' },
  { href: '/customers', label: 'Customers', icon: Contact, cap: 'customers' },
  { href: '/claims/new', label: 'Log a claim', icon: TriangleAlert, cap: 'claims' },
  { href: '/claims', label: 'My claims', icon: ClipboardList, cap: 'claims' },
  { href: '/admin/claims', label: 'Review claims', icon: ClipboardList, cap: 'resolveClaims' },
  { href: '/team', label: 'My team', icon: UsersRound, cap: 'team' },
];

const manage: Action[] = [
  { href: '/admin/leads', label: 'Expo leads', icon: ArrowRightFromLine, cap: 'leads' },
  { href: '/admin/products', label: 'Products', icon: Boxes, cap: 'manageMedia' },
  { href: '/admin/products/import', label: 'Bulk import', icon: FileUp, cap: 'manageProducts' },
  { href: '/admin/products/banners', label: 'Home banners', icon: ImageIcon, cap: 'manageMedia' },
  { href: '/admin/qr-studio', label: 'QR stickers', icon: QrCode, cap: 'qrStudio' },
  { href: '/admin/employees', label: 'Staff', icon: Users, cap: 'manageEmployees' },
  { href: '/admin/staff-media', label: 'Staff photos & IDs', icon: IdCard, cap: 'manageMedia' },
  { href: '/admin/settings', label: 'Settings', icon: Settings, cap: 'manageSettings' },
];

const QUICK_BRANDS: { view: BrandView; label: string }[] = [
  { view: 'WESTLA', label: BRAND_VIEW_LABEL.WESTLA },
  { view: 'WONDERWOOD', label: BRAND_VIEW_LABEL.WONDERWOOD },
  { view: 'BOTH', label: 'All' },
];

function greeting(): string {
  const hour = Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date())) % 24;
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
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
  const { profile } = viewer;
  const first = profile.full_name.split(/\s+/)[0];
  const roleSubtitle =
    profile.department && profile.department !== ROLE_LABEL[profile.role]
      ? `${ROLE_LABEL[profile.role]} · ${profile.department}`
      : (profile.designation ?? ROLE_LABEL[profile.role]);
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

  // Media-only people (Digital Marketing): their three jobs, one tap from Home.
  const mediaJobs =
    can(profile, 'manageMedia') && !can(profile, 'manageProducts')
      ? [
          { href: '/admin/products', label: 'Manage product photos', note: 'Colour galleries, main colour, description', icon: Boxes },
          { href: '/admin/products/banners', label: 'Home banners', note: 'Photos and videos on this screen', icon: ImageIcon },
          { href: '/admin/staff-media', label: 'Staff photos & IDs', note: 'Portraits and ID cards', icon: IdCard },
        ]
      : [];

  // Price-free roles (warehouse, production, Digital Marketing): scan strip + price-free pieces + categories + permitted tools, zero prices.
  if (!viewer.priced) {
    const browse = can(profile, 'catalogue');
    const view = await getBrandView();
    // Banners are photos and clips only (no product data), so the hero is the same price-free one everyone sees.
    const [categories, sample, hero] = browse
      ? await Promise.all([getCategoryChips(view), listCatalogue(viewer, { view, limit: 4 }), getHeroBannerSlides(view)])
      : [[], { cards: [], hasMore: false }, null];
    const cards = placed(tools.filter((a) => (a.href === '/team' || a.href === '/claims') && can(profile, a.cap)));
    // Everyone lands on Home now, so the warehouse's three daily jobs are one tap away right here.
    const daily = [
      ...mediaJobs,
      can(profile, 'scan') ? { href: '/scan', label: 'Scan QR', note: 'Open a product from its sticker', icon: ScanLine } : null,
      can(profile, 'claims') ? { href: '/claims/new', label: 'Log a claim', note: 'Damage or return on a delivered order', icon: TriangleAlert } : null,
      browse ? { href: '/catalogue', label: 'Browse catalogue', note: 'Specs and photos, no prices', icon: Boxes } : null,
    ].filter((a): a is NonNullable<typeof a> => a !== null && canOpen(profile, a.href));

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

        {hero ? <HomeHero view={view} slides={hero.slides} delayMs={hero.delayMs} isCustom={hero.isCustom} href="/catalogue" /> : null}

        {daily.length ? (
          <nav aria-label="Daily jobs" className="grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-3">
            {daily.map(({ href, label, note, icon: Icon }, i) => (
              <Link
                key={href}
                href={href}
                className={cn(
                  'press flex min-h-16 items-center gap-3 rounded-card border px-4 py-3 transition-colors',
                  i === 0 ? 'border-primary bg-primary text-on-primary hover:bg-primary-hover' : 'border-line bg-surface text-ink hover:bg-tint',
                )}
              >
                <Icon className="size-5 shrink-0" strokeWidth={1.7} aria-hidden />
                <span className="min-w-0">
                  <span className="block text-[15px] font-semibold">{label}</span>
                  <span className={cn('block text-xs', i === 0 ? 'text-on-primary/80' : 'text-muted')}>{note}</span>
                </span>
              </Link>
            ))}
          </nav>
        ) : null}

        {browse && sample.cards.length > 0 ? (
          <section aria-labelledby="wh-featured-h" className="flex flex-col gap-4">
            <div className="flex items-end justify-between gap-3">
              <h2 id="wh-featured-h" className="font-display text-xl font-bold tracking-[-0.03em] text-ink">
                Catalogue pieces
              </h2>
              <Link href="/catalogue" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-ink-2 underline-offset-4 hover:text-ink hover:underline">
                View all <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-6 sm:gap-y-10 xl:grid-cols-4">
              {sample.cards.map((c, i) => (
                <div key={c.id} className="stagger-in flex" style={{ '--i': i } as React.CSSProperties}>
                  <ProductCard card={c} eager={i < 2} showBrand={view === 'BOTH'} />
                </div>
              ))}
            </div>
          </section>
        ) : null}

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

        {!browse && !cards.length && !daily.length ? <p className="text-muted">Nothing is switched on for your account yet. Ask your manager.</p> : null}
      </div>
    );
  }

  // Priced showroom lobby
  const view = await getBrandView();
  const browse = can(profile, 'catalogue');
  const canCustomers = can(profile, 'customers');

  const [hero, catalogueSample, customerDetail, handed] = await Promise.all([
    browse ? getHeroBannerSlides(view) : Promise.resolve(null),
    browse ? listCatalogue(viewer, { view, limit: 8 }) : Promise.resolve({ cards: [], hasMore: false }),
    canCustomers && viewer.customer ? getCustomerDetail(viewer.customer.customerId) : Promise.resolve(null),
    canCustomers ? listHandedVisits(profile.id, viewer.customer?.visitId) : Promise.resolve([]),
  ]);

  const exploreHref = viewer.customer ? `/catalogue?brand=${view}` : '/catalogue';
  const activeBar: ActiveBarCustomer | null =
    viewer.customer && canCustomers
      ? {
          customerId: viewer.customer.customerId,
          full_name: viewer.customer.full_name,
          business_name: viewer.customer.business_name,
          segment: viewer.customer.segment,
          gst_health_status: viewer.customer.gst_health_status,
          hasGstin: Boolean(customerDetail?.customer.gstin),
          visitCount: customerDetail?.customer.visit_count ?? 1,
        }
      : null;

  // "New customer visit" sits in the customer bar below the hero, so it is not repeated in the quick links.
  const quickTools = placed(tools.filter((a) => can(profile, a.cap) && !(profile.role === 'super_admin' && a.href === '/claims') && !(canCustomers && a.href === '/customers/new')));
  const manageActions = mediaJobs.length ? [] : placed(manage.filter((a) => can(profile, a.cap)));
  const ordersPlacement = can(profile, 'orders') ? navPlacement(profile, '/orders') : 'none';
  const manageTitle = manageActions.some((a) => a.cap !== 'manageProducts' && a.cap !== 'manageMedia' && a.cap !== 'qrStudio') ? 'Manage the catalogue and team' : 'Manage the catalogue';
  const isOwner = profile.role === 'super_admin';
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

        {browse && brandSplitAllowed(viewer) ? (
          <div translate="no" className="flex items-center gap-1.5">
            {QUICK_BRANDS.map((b) => (
              <Link
                key={b.view}
                href={`/catalogue?brand=${b.view}`}
                className={cn(
                  'press hit-44 inline-flex h-10 items-center rounded-full border px-4 text-[13px]',
                  view === b.view
                    ? 'border-primary bg-primary font-semibold text-on-primary'
                    : 'border-line bg-surface font-medium text-ink-2 hover:bg-tint hover:text-ink',
                )}
              >
                {b.label}
              </Link>
            ))}
          </div>
        ) : null}
      </div>

      {deniedNote}

      {mediaJobs.length ? (
        <nav aria-label="Daily jobs" className="flex flex-wrap gap-2">
          {mediaJobs.map((j) => (
            <ToolPill key={j.href} action={{ href: j.href, label: j.label, icon: j.icon, cap: 'manageMedia' }} />
          ))}
        </nav>
      ) : null}

      <HandedVisits visits={handed} />

      {browse && hero ? (
        <HomeHero view={view} slides={hero.slides} delayMs={hero.delayMs} isCustom={hero.isCustom} href={exploreHref} />
      ) : (
        <h1 className="page-title">{roleSubtitle}</h1>
      )}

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
            {ownerConsole.map(({ href, label, icon: Icon }) => (
              <Link key={href} href={href} className="press flex min-h-14 items-center gap-2.5 rounded-panel border border-line bg-paper px-3 text-sm font-medium text-ink hover:bg-tint">
                <Icon className="size-4 shrink-0 text-primary" strokeWidth={1.7} aria-hidden />
                <span className="min-w-0 leading-tight">{label}</span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {canCustomers ? <HomeCustomerBar active={activeBar} catalogueHref={exploreHref} ordersPlacement={ordersPlacement} canOpenCustomers={canOpen(profile, '/customers')} canOpenOrders={canOpen(profile, '/orders')} canCreateOrders={canAccess(profile, 'create_orders')} /> : null}

      {browse && catalogueSample.cards.length > 0 ? (
        <section aria-labelledby="featured-h" className="flex flex-col gap-4">
          <div className="flex items-end justify-between gap-4">
            <h2 id="featured-h" className="font-display text-2xl font-bold tracking-[-0.03em] text-ink">
              Featured pieces
            </h2>
            <Link href={exploreHref} className="inline-flex min-h-11 shrink-0 items-center gap-1 text-sm font-medium text-ink underline-offset-4 hover:underline">
              Full catalogue <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">
            {catalogueSample.cards.map((c, i) => (
              <div key={c.id} className="stagger-in flex" style={{ '--i': i } as React.CSSProperties}>
                <ProductCard card={c} eager={i < 4} showBrand={view === 'BOTH'} />
              </div>
            ))}
          </div>
        </section>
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
