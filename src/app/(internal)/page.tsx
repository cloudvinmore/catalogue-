import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowRight, Boxes, ClipboardList, Contact, Download, FileSpreadsheet, ImageIcon, QrCode, ScanLine, Settings, TriangleAlert, UserPlus, Users, UsersRound } from 'lucide-react';
import { can, type Capability } from '@/lib/auth/roles';
import { getBrandView, getCategoryChips, getHeroBannerSlides, getViewer, listCatalogue } from '@/lib/catalogue';
import { BRAND_VIEW_LABEL, type BrandView } from '@/lib/catalogue-shared';
import { getCustomerDetail } from '@/lib/customers';
import { ROLE_LABEL } from '@/lib/types';
import { categoryHref } from '@/components/category-chips';
import { HomeCustomerBar, type ActiveBarCustomer } from '@/components/home-customer-bar';
import { HomeHero } from '@/components/home-hero';
import { ProductCard } from '@/components/product-card';
import { Alert } from '@/components/ui/card';
import { cn } from '@/lib/utils';

type Action = { href: string; label: string; icon: typeof Boxes; cap: Capability };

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
  { href: '/admin/leads', label: 'Expo leads', icon: Download, cap: 'leads' },
  { href: '/admin/products', label: 'Products', icon: Boxes, cap: 'manageProducts' },
  { href: '/admin/products/import', label: 'Bulk import', icon: FileSpreadsheet, cap: 'manageProducts' },
  { href: '/admin/products/banners', label: 'Home banners', icon: ImageIcon, cap: 'manageProducts' },
  { href: '/admin/qr-studio', label: 'QR stickers', icon: QrCode, cap: 'qrStudio' },
  { href: '/admin/employees', label: 'Staff', icon: Users, cap: 'manageEmployees' },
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
      className="inline-flex h-10 items-center gap-2 rounded-full border border-line bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-tint"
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
  const deniedNote = denied ? <Alert tone="error">That page is not available for your account.</Alert> : null;

  // Price-free roles (warehouse, production): scan strip + price-free pieces + categories + permitted tools, zero prices.
  if (!viewer.priced) {
    const browse = can(profile, 'catalogue');
    const view = await getBrandView();
    const [categories, sample] = browse
      ? await Promise.all([getCategoryChips(view), listCatalogue(viewer, { view, limit: 4 })])
      : [[], { cards: [], hasMore: false }];
    const cards = tools.filter((a) => (a.href === '/team' || a.href.startsWith('/claims')) && can(profile, a.cap));

    return (
      <div className="flex flex-col gap-6 pb-24 lg:pb-10">
        <div>
          <p className="text-sm font-medium text-muted">
            {greeting()}, {first}
          </p>
          <h1 className="page-title mt-1">{roleSubtitle}</h1>
        </div>

        {deniedNote}

        {browse ? (
          <section className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="micro text-muted">Warehouse &amp; production</p>
                <p className="mt-1 font-display text-xl font-bold tracking-[-0.02em] text-ink">Scan a product or box QR</p>
              </div>
              <Link href="/scan" className="inline-flex h-10 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-on-primary transition-colors hover:bg-primary-hover">
                <ScanLine className="size-4" /> Scan QR
              </Link>
            </div>
          </section>
        ) : null}

        {browse && sample.cards.length > 0 ? (
          <section aria-labelledby="wh-featured-h" className="flex flex-col gap-4">
            <div className="flex items-end justify-between gap-3">
              <h2 id="wh-featured-h" className="font-display text-xl font-bold tracking-[-0.03em] text-ink">
                Catalogue pieces
              </h2>
              <Link href="/catalogue" className="inline-flex items-center gap-1 text-xs font-medium text-muted underline-offset-4 hover:text-ink hover:underline">
                View all <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </div>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {sample.cards.map((c, i) => (
                <ProductCard key={c.id} card={c} eager={i < 2} showBrand={view === 'BOTH'} />
              ))}
            </div>
          </section>
        ) : null}

        {cards.length ? (
          <section>
            <p className="micro mb-2.5 text-muted">Quick tools</p>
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
                    className="rounded-full border border-line bg-surface px-4 py-2 text-xs font-medium text-ink-2 transition-colors hover:bg-tint hover:text-ink"
                  >
                    {c.category}
                  </Link>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted">No products yet. Use the search bar or scan a sticker.</p>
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

  const [hero, catalogueSample, customerDetail] = await Promise.all([
    browse ? getHeroBannerSlides(view) : Promise.resolve(null),
    browse ? listCatalogue(viewer, { view, limit: 8 }) : Promise.resolve({ cards: [], hasMore: false }),
    canCustomers && viewer.customer ? getCustomerDetail(viewer.customer.customerId) : Promise.resolve(null),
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

  const quickTools = tools.filter((a) => can(profile, a.cap) && !(profile.role === 'super_admin' && a.href === '/claims'));
  const manageActions = manage.filter((a) => can(profile, a.cap));
  const manageTitle = manageActions.some((a) => a.cap !== 'manageProducts' && a.cap !== 'qrStudio') ? 'Manage the catalogue and team' : 'Manage the catalogue';

  return (
    <div className="flex flex-col gap-6 pb-24 lg:gap-7 lg:pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-base font-semibold text-ink sm:text-lg">
            {greeting()}, {first}
          </p>
          <p className="text-xs text-muted">{roleSubtitle}</p>
        </div>

        {browse ? (
          <div translate="no" className="flex items-center gap-1.5">
            {QUICK_BRANDS.map((b) => (
              <Link
                key={b.view}
                href={`/catalogue?brand=${b.view}`}
                className={cn(
                  'rounded-full border px-3.5 py-1.5 text-xs transition-colors',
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

      {browse && hero ? (
        <HomeHero view={view} slides={hero.slides} delayMs={hero.delayMs} isCustom={hero.isCustom} href={exploreHref} />
      ) : (
        <h1 className="page-title">{roleSubtitle}</h1>
      )}

      {canCustomers ? <HomeCustomerBar active={activeBar} catalogueHref={exploreHref} /> : null}

      {browse && catalogueSample.cards.length > 0 ? (
        <section aria-labelledby="featured-h" className="flex flex-col gap-4">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="micro text-muted">Curated collection</p>
              <h2 id="featured-h" className="mt-1 font-display text-2xl font-bold tracking-[-0.03em] text-ink">
                Featured pieces
              </h2>
            </div>
            <Link href={exploreHref} className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-ink underline-offset-4 hover:underline">
              Full catalogue <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {catalogueSample.cards.map((c, i) => (
              <ProductCard key={c.id} card={c} eager={i < 4} showBrand={view === 'BOTH'} />
            ))}
          </div>
        </section>
      ) : null}

      {quickTools.length ? (
        <section aria-labelledby="daily-h" className="flex flex-col gap-3 border-t border-line pt-5">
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

      {manageActions.length ? (
        <section aria-labelledby="manage-h" className="flex flex-col gap-3 border-t border-line pt-5">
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
