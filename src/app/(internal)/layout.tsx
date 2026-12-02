import Link from 'next/link';
import { redirect } from 'next/navigation';
import { LogOut } from 'lucide-react';
import { signOut } from '@/app/login/actions';
import { can, isInternalRole } from '@/lib/auth/roles';
import { canAccess } from '@/lib/auth/permissions';
import { PresentExit } from '@/components/present-exit';
import { Flash } from '@/components/flash';
import { brandSplitAllowed, getBrandView, getCategoryChips, getViewer } from '@/lib/catalogue';
import { themeForView } from '@/lib/catalogue-shared';
import { manageNav, navPlacement, primaryNav, sideExtraNav } from '@/lib/nav';
import { draftItemCount } from '@/lib/orders';
import { ROLE_LABEL } from '@/lib/types';
import { initialsOf } from '@/lib/utils';
import { BrandThemeScope } from '@/components/brand-theme-scope';
import { BrandThemeSync } from '@/components/brand-theme-sync';
import { BottomNav, SideNav } from '@/components/nav-links';
import { PasskeyPrompt } from '@/components/passkey-prompt';
import { ThemeToggle } from '@/components/theme-toggle';
import { TopBar } from '@/components/top-bar';

export default async function InternalLayout({ children }: { children: React.ReactNode }) {
  // Independent reads in parallel; the chips RPC returns nothing to a non-internal session anyway.
  const [viewer, brand] = await Promise.all([getViewer(), getBrandView()]);
  if (!viewer || !isInternalRole(viewer.profile.role)) redirect('/login');
  const { profile, presenting } = viewer;
  const categories = !presenting && canAccess(profile, 'view_catalogue') ? await getCategoryChips(brand) : [];
  // Orders badge: items in the active customer's open draft. Only people who create orders reach this query (never warehouse).
  const draftCount = !presenting && canAccess(profile, 'create_orders') && viewer.customer ? await draftItemCount(viewer.customer.customerId) : 0;
  const withBadge = (items: ReturnType<typeof primaryNav>) => items.map((i) => (i.icon === 'orders' && draftCount ? { ...i, badge: draftCount } : i));
  const main = withBadge(primaryNav(profile));
  // The sidebar lists /admin pages under "Manage", so the bottom bar's Admin (owner) or Products (catalogue editor) tab is left out of its main list.
  const sideMain = [...main.filter((i) => !i.href.startsWith('/admin')), ...sideExtraNav(profile)];
  const manage = manageNav(profile);
  const ordersPlacement = can(profile, 'orders') ? navPlacement(profile, '/orders') : 'none';

  return (
    <BrandThemeScope view={brand} lockView={!brandSplitAllowed(viewer)} className="min-h-dvh bg-paper transition-colors duration-300 lg:pl-64">
      <BrandThemeSync theme={themeForView(brand)} />
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col justify-between border-r border-line bg-surface px-4 pt-6 pb-5 transition-colors duration-300 lg:flex">
        <div className="flex flex-col gap-9">
          <Link href={presenting ? '/catalogue' : '/'} translate="no" className="font-display self-start px-3.5 text-2xl font-bold tracking-[-0.04em] lowercase leading-none text-ink" aria-label="INDFURN home">
            indfurn.
          </Link>
          {presenting ? null : <SideNav main={sideMain} manage={manage} />}
        </div>
        {/* Customer view keeps the empty sidebar (nothing jumps), with no name, account or sign-out in it. */}
        {presenting ? null : (
        <div className="flex items-center gap-1 rounded-2xl border border-line bg-paper p-2 pl-3">
          <Link href="/account" className="mr-1 flex min-w-0 flex-1 items-center gap-3" title="Account, Face ID and fingerprint">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-on-primary">
              {initialsOf(profile.full_name)}
            </span>
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-sm font-semibold text-ink">{profile.full_name}</p>
              <p className="mt-0.5 truncate text-xs text-muted">{profile.department && profile.department !== ROLE_LABEL[profile.role] ? `${ROLE_LABEL[profile.role]}, ${profile.department}` : ROLE_LABEL[profile.role]}</p>
            </div>
          </Link>
          <ThemeToggle className="size-10 shrink-0 text-muted hover:text-ink" />
          <form action={signOut}>
            <button type="submit" aria-label="Sign out" title="Sign out" className="flex size-10 items-center justify-center rounded-full text-muted transition-colors hover:bg-tint hover:text-ink">
              <LogOut className="size-4" />
            </button>
          </form>
        </div>
        )}
      </aside>

      <div className="flex min-h-dvh flex-col">
        <TopBar profile={profile} categories={categories} priceMode={viewer.priceMode} customer={viewer.customer} brand={brand} priceLocked={viewer.priceLocked} draftCount={draftCount} ordersPlacement={ordersPlacement} presenting={presenting} />
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:px-8 md:pt-8 lg:px-10 lg:pb-16">
          {presenting ? null : <PasskeyPrompt userId={profile.id} />}
          {children}
        </main>
      </div>
      {presenting ? <PresentExit /> : <BottomNav items={main} />}
      <Flash />
    </BrandThemeScope>
  );
}
