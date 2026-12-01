import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Boxes, ClipboardList, Contact, Download, FileSpreadsheet, ImageIcon, QrCode, ScanLine, Settings, TriangleAlert, UserPlus, Users, UsersRound } from 'lucide-react';
import { can, type Capability } from '@/lib/auth/roles';
import { getBrandView, getCategoryChips, getHeroBannerUrl, getViewer } from '@/lib/catalogue';
import { categoryHref } from '@/components/category-chips';
import { HomeHero } from '@/components/home-hero';
import { Alert } from '@/components/ui/card';
import { cn } from '@/lib/utils';

type Action = { href: string; label: string; note: string; icon: typeof Boxes; cap: Capability };

const visits: Action[] = [
  { href: '/customers/new', label: 'New customer visit', note: 'Save the visitor and open the catalogue', icon: UserPlus, cap: 'customers' },
  { href: '/customers', label: 'Customers', note: 'Find a dealer or past visitor', icon: Contact, cap: 'customers' },
  { href: '/orders', label: 'Orders', note: 'Drafts, quotations and proforma invoices', icon: ClipboardList, cap: 'orders' },
];

const team: Action[] = [{ href: '/team', label: 'My team', note: 'Add staff, switch features, print ID cards', icon: UsersRound, cap: 'team' }];

const daily: Action[] = [
  { href: '/scan', label: 'Scan QR', note: 'Point the camera at a sticker', icon: ScanLine, cap: 'scan' },
  { href: '/claims/new', label: 'Log a claim', note: 'Damage, missing part or return', icon: TriangleAlert, cap: 'claims' },
  { href: '/claims', label: 'My claims', note: 'Claims you have logged', icon: ClipboardList, cap: 'claims' },
  { href: '/admin/claims', label: 'Review claims', note: 'Photos, status and notes', icon: ClipboardList, cap: 'resolveClaims' },
];

const manage: Action[] = [
  { href: '/admin/leads', label: 'Expo leads', note: 'Visitors, filters and Excel export', icon: Download, cap: 'leads' },
  { href: '/admin/products', label: 'Products', note: 'Add and edit products and photos', icon: Boxes, cap: 'manageProducts' },
  { href: '/admin/products/import', label: 'Bulk import', note: 'Add many products from Excel', icon: FileSpreadsheet, cap: 'manageProducts' },
  { href: '/admin/products/banners', label: 'Home banners', note: 'The photo at the top of Home', icon: ImageIcon, cap: 'manageProducts' },
  { href: '/admin/qr-studio', label: 'QR stickers', note: 'Print sheets or thermal labels', icon: QrCode, cap: 'qrStudio' },
  { href: '/admin/employees', label: 'Staff', note: 'Accounts and ID cards', icon: Users, cap: 'manageEmployees' },
  { href: '/admin/settings', label: 'Settings', note: 'Company, bank and discount', icon: Settings, cap: 'manageSettings' },
];

function greeting(): string {
  const hour = Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date())) % 24;
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

/** Tactile tile: icon top-left, name and one line of what it opens at the foot. The first tile of a group is the filled one. */
function ActionCard({ action, primary = false }: { action: Action; primary?: boolean }) {
  const Icon = action.icon;
  return (
    <Link
      href={action.href}
      className={cn(
        'group flex min-h-[8.5rem] flex-col justify-between gap-5 rounded-2xl border p-4 transition-[background-color,border-color,transform] duration-200 ease-[var(--ease-out)] active:scale-[0.985] sm:p-5',
        primary ? 'col-span-2 border-primary bg-primary text-on-primary hover:bg-primary-hover md:col-span-1' : 'border-line bg-surface hover:border-line-strong hover:bg-tint/35',
      )}
    >
      <Icon className={cn('size-[22px]', primary ? 'text-on-primary' : 'text-primary')} strokeWidth={1.5} aria-hidden />
      <span className="min-w-0">
        <span className="block text-[15px] leading-snug font-semibold">{action.label}</span>
        <span className={cn('mt-0.5 block text-[13px] leading-snug', primary ? 'text-on-primary/75' : 'text-muted')}>{action.note}</span>
      </span>
    </Link>
  );
}

/** Editorial greeting: the person's first name in the display face, their role underneath. */
function Greeting({ first, designation }: { first: string; designation: string | null }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h1 className="page-title md:text-[48px]">
        {greeting()}, {first}
      </h1>
      <p className="text-muted">{designation ?? 'INDFURN staff'}</p>
    </div>
  );
}

const sectionTitle = 'mb-4 font-display text-[26px] leading-tight font-medium tracking-[-0.01em] md:text-[28px]';

export default async function HomePage({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const [{ denied }, viewer] = await Promise.all([searchParams, getViewer()]);
  if (!viewer) redirect('/login');
  const { profile } = viewer;
  const first = profile.full_name.split(/\s+/)[0];
  const deniedNote = denied ? <Alert tone="error">That page is not available for your account.</Alert> : null;

  // Price-free people (warehouse, production): big scan button + category chips only, and only what their flags allow.
  if (!viewer.priced) {
    const browse = can(profile, 'catalogue');
    const categories = browse ? await getCategoryChips(await getBrandView()) : [];
    const cards = [...team, ...daily.filter((a) => a.href.startsWith('/claims'))].filter((a) => can(profile, a.cap));
    return (
      <div className="mx-auto flex max-w-xl flex-col gap-8">
        <Greeting first={first} designation={profile.designation} />
        {deniedNote}
        {browse ? (
          <Link
            href="/scan"
            className="group relative flex h-44 flex-col items-start justify-between overflow-hidden rounded-3xl bg-primary p-6 text-on-primary transition-[background-color,transform] duration-200 hover:bg-primary-hover active:scale-[0.99]"
          >
            <span className="pointer-events-none absolute inset-2.5 rounded-[20px] border border-on-primary/20" aria-hidden />
            <ScanLine className="size-7" strokeWidth={1.5} />
            <span>
              <span className="block font-display text-[30px] leading-tight font-medium">Scan a product or box</span>
              <span className="mt-1 block text-sm text-on-primary/75">Opens the product with its colour and SKU</span>
            </span>
          </Link>
        ) : null}
        {cards.length ? (
          <div className="grid grid-cols-2 gap-3">
            {cards.map((a) => (
              <ActionCard key={a.href} action={a} />
            ))}
          </div>
        ) : null}
        {browse ? (
          <section>
            <h2 className={sectionTitle}>Find by category</h2>
            {categories.length ? (
              <div className="flex flex-wrap gap-2">
                {categories.map((c) => (
                  <Link
                    key={c.category}
                    href={categoryHref(c.category)}
                    className="rounded-full border border-line bg-surface px-4 py-2.5 text-[15px] font-medium transition-colors hover:border-primary hover:text-primary"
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

  // One hero for the brand pool being presented (a customer's pool while a visit is active, else the last catalogue chosen, else all brands).
  const view = await getBrandView();
  const browse = can(profile, 'catalogue');
  const heroImage = browse ? await getHeroBannerUrl(view) : null;
  // With a customer the hero opens straight into their pool; without one the catalogue asks which pool to browse.
  const exploreHref = viewer.customer ? `/catalogue?brand=${view}` : '/catalogue';

  // New visit first, then the daily tools, then the team. The first card is the filled one.
  const [newVisit, customers, orders] = visits;
  const [scan, ...claims] = daily;
  const dailyActions = [newVisit, scan, orders, customers, ...claims, ...team].filter((a) => can(profile, a.cap) && !(profile.role === 'super_admin' && a.href === '/claims'));
  const manageActions = manage.filter((a) => can(profile, a.cap));
  // A catalogue editor manages products only; the owner also manages people, leads and settings.
  const manageTitle = manageActions.some((a) => a.cap !== 'manageProducts' && a.cap !== 'qrStudio') ? 'Manage the catalogue and team' : 'Manage the catalogue';

  return (
    <div className="flex flex-col gap-9 md:gap-12">
      <Greeting first={first} designation={profile.designation} />
      {deniedNote}

      {browse ? <HomeHero view={view} imageUrl={heroImage} href={exploreHref} /> : null}

      {dailyActions.length ? (
        <section aria-labelledby="daily-h">
          <h2 id="daily-h" className={sectionTitle}>
            Quick actions
          </h2>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4">
            {dailyActions.map((a, i) => (
              <ActionCard key={a.href} action={a} primary={i === 0} />
            ))}
          </div>
        </section>
      ) : null}

      {manageActions.length ? (
        <section aria-labelledby="manage-h">
          <h2 id="manage-h" className={sectionTitle}>
            {manageTitle}
          </h2>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4">
            {manageActions.map((a) => (
              <ActionCard key={a.href} action={a} />
            ))}
          </div>
        </section>
      ) : null}

    </div>
  );
}
