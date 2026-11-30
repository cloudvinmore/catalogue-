import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Boxes, ClipboardList, Contact, Download, FileSpreadsheet, ImageOff, QrCode, ScanLine, Settings, TriangleAlert, UserPlus, Users, UsersRound } from 'lucide-react';
import { can, type Capability } from '@/lib/auth/roles';
import { getBrandTiles, getBrandView, getCategoryChips, getViewer } from '@/lib/catalogue';
import { BRAND_VIEW_LABEL } from '@/lib/catalogue-shared';
import { brandDot } from '@/components/ui/badge';
import { categoryHref } from '@/components/category-chips';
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
  { href: '/scan', label: 'Scan a product', note: 'Point the camera at a sticker', icon: ScanLine, cap: 'scan' },
  { href: '/claims/new', label: 'Log a claim', note: 'Damage, missing part or return', icon: TriangleAlert, cap: 'claims' },
  { href: '/claims', label: 'My claims', note: 'Claims you have logged', icon: ClipboardList, cap: 'claims' },
  { href: '/admin/claims', label: 'Review claims', note: 'Photos, status and notes', icon: ClipboardList, cap: 'resolveClaims' },
];

const manage: Action[] = [
  { href: '/admin/leads', label: 'Expo leads', note: 'Visitors, filters and Excel export', icon: Download, cap: 'leads' },
  { href: '/admin/products', label: 'Products', note: 'Add and edit products and photos', icon: Boxes, cap: 'manageProducts' },
  { href: '/admin/products/import', label: 'Bulk import', note: 'Add many products from Excel', icon: FileSpreadsheet, cap: 'manageProducts' },
  { href: '/admin/qr-studio', label: 'QR stickers', note: 'Print sheets or thermal labels', icon: QrCode, cap: 'qrStudio' },
  { href: '/admin/employees', label: 'Staff', note: 'Accounts and ID cards', icon: Users, cap: 'manageEmployees' },
  { href: '/admin/settings', label: 'Settings', note: 'Company, bank and discount', icon: Settings, cap: 'manageSettings' },
];

function greeting(): string {
  const hour = Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date())) % 24;
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

function ActionCard({ action, primary = false }: { action: Action; primary?: boolean }) {
  const Icon = action.icon;
  return (
    <Link
      href={action.href}
      className={cn(
        'group flex items-center gap-3.5 rounded-2xl border p-4 transition-colors',
        primary ? 'border-ink bg-ink text-white hover:bg-ink-2' : 'border-line bg-surface hover:border-line-strong',
      )}
    >
      <span className={cn('flex size-11 shrink-0 items-center justify-center rounded-full', primary ? 'bg-white/12' : 'bg-paper')}>
        <Icon className="size-5" strokeWidth={1.9} />
      </span>
      <span className="min-w-0">
        <span className="block font-semibold">{action.label}</span>
        <span className={cn('block text-sm leading-snug', primary ? 'text-white/70' : 'text-muted')}>{action.note}</span>
      </span>
    </Link>
  );
}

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
      <div className="mx-auto flex max-w-xl flex-col gap-7">
        <div>
          <h1 className="text-[26px] leading-tight font-semibold">
            {greeting()}, {first}
          </h1>
          <p className="text-muted">{profile.designation ?? 'INDFURN staff'}</p>
        </div>
        {deniedNote}
        {browse ? (
          <Link href="/scan" className="flex h-36 flex-col items-start justify-between rounded-3xl bg-ink p-5 text-white transition-colors hover:bg-ink-2">
            <span className="flex size-12 items-center justify-center rounded-full bg-white/12">
              <ScanLine className="size-6" />
            </span>
            <span>
              <span className="block text-xl font-semibold">Scan a product or box</span>
              <span className="block text-sm text-white/70">Opens the product with its colour and SKU</span>
            </span>
          </Link>
        ) : null}
        {cards.length ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {cards.map((a) => (
              <ActionCard key={a.href} action={a} />
            ))}
          </div>
        ) : null}
        {browse ? (
          <section>
            <h2 className="mb-3 text-base font-semibold">Find by category</h2>
            {categories.length ? (
              <div className="flex flex-wrap gap-2">
                {categories.map((c) => (
                  <Link key={c.category} href={categoryHref(c.category)} className="rounded-full border border-line bg-surface px-4 py-2.5 text-[15px] font-medium hover:border-ink">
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

  const tiles = can(profile, 'catalogue') ? await getBrandTiles() : [];
  const dailyActions = [...team, ...visits, ...daily].filter((a) => can(profile, a.cap) && !(profile.role === 'super_admin' && a.href === '/claims'));
  const manageActions = manage.filter((a) => can(profile, a.cap));

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-[26px] leading-tight font-semibold md:text-3xl">
          {greeting()}, {first}
        </h1>
        <p className="text-muted">{profile.designation ?? 'INDFURN staff'}</p>
      </div>
      {deniedNote}

      {tiles.length ? (
      <section aria-labelledby="brands-h">
        <h2 id="brands-h" className="mb-3 text-base font-semibold">
          Browse the catalogue
        </h2>
        <ul className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:grid md:grid-cols-3 md:gap-5 md:overflow-visible md:px-0">
          {tiles.map((t) => (
            <li key={t.brand} className="w-[58%] shrink-0 snap-start sm:w-[40%] md:w-auto">
              <Link href={`/catalogue?brand=${t.view}`} className="group block overflow-hidden rounded-2xl border border-line bg-surface transition-colors hover:border-line-strong">
                <span className="block aspect-[5/4] overflow-hidden bg-white">
                  {t.photoUrl ? (
                    <img src={t.photoUrl} alt={t.name ?? BRAND_VIEW_LABEL[t.view]} loading="eager" decoding="async" className="size-full object-cover object-[50%_72%] transition-transform duration-500 group-hover:scale-[1.03]" />
                  ) : (
                    <span className="flex size-full items-center justify-center text-muted">
                      <ImageOff className="size-6" />
                    </span>
                  )}
                </span>
                <span className="block px-4 py-3">
                  <span className="flex items-center gap-2 font-semibold">
                    <span className={cn('size-2.5 rounded-full', brandDot[t.brand])} aria-hidden />
                    {t.brand === 'GENERAL' ? 'General' : BRAND_VIEW_LABEL[t.view]}
                  </span>
                  <span className="block text-sm text-muted">{t.count} products</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      ) : null}

      {dailyActions.length ? (
      <section aria-labelledby="daily-h">
        <h2 id="daily-h" className="mb-3 text-base font-semibold">
          Quick actions
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {dailyActions.map((a, i) => (
            <ActionCard key={a.href} action={a} primary={i === 0} />
          ))}
        </div>
      </section>
      ) : null}

      {manageActions.length ? (
        <section aria-labelledby="manage-h">
          <h2 id="manage-h" className="mb-3 text-base font-semibold">
            Manage the catalogue and team
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {manageActions.map((a) => (
              <ActionCard key={a.href} action={a} />
            ))}
          </div>
        </section>
      ) : null}

    </div>
  );
}
