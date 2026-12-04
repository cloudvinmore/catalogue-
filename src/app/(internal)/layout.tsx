import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Lock, LogOut } from 'lucide-react';
import { signOut } from '@/app/login/actions';
import { can, isInternalRole } from '@/lib/auth/roles';
import { canAccess } from '@/lib/auth/permissions';
import { IdleLock } from '@/components/idle-lock';
import { LockNowButton } from '@/components/locked-note';
import { Flash } from '@/components/flash';
import { DraftKeeper } from '@/components/draft-keeper';
import { OfflineStrip } from '@/components/connection-badge';
import { brandSplitAllowed, getBrandView, getCategoryChips, getViewer } from '@/lib/catalogue';
import { manageNav, navPlacement, primaryNav, sideExtraNav } from '@/lib/nav';
import { draftItemCount } from '@/lib/orders';
import { ROLE_LABEL } from '@/lib/types';
import { Avatar } from '@/components/avatar';
import { BrandThemeScope } from '@/components/brand-theme-scope';
import { BottomNav, SideNav } from '@/components/nav-links';
import { PasskeyPrompt } from '@/components/passkey-prompt';
import { ThemeToggle } from '@/components/theme-toggle';
import { TopBar } from '@/components/top-bar';

export default async function InternalLayout({ children }: { children: React.ReactNode }) {
  // Independent reads in parallel; the chips RPC returns nothing to a non-internal session anyway.
  const [viewer, brand] = await Promise.all([getViewer(), getBrandView()]);
  if (!viewer || !isInternalRole(viewer.profile.role)) redirect('/login');
  if (viewer.profile.mustChangePassword) redirect('/change-password');
  const { profile } = viewer;
  // Orders badge: items in the active customer's open draft. Only people who create orders reach that query (never warehouse).
  const [categories, draftCount] = await Promise.all([
    canAccess(profile, 'view_catalogue') ? getCategoryChips(brand) : [],
    canAccess(profile, 'create_orders') && viewer.customer ? draftItemCount(viewer.customer.customerId) : 0,
  ]);
  const withBadge = (items: ReturnType<typeof primaryNav>) => items.map((i) => (i.icon === 'orders' && draftCount ? { ...i, badge: draftCount } : i));
  const main = withBadge(primaryNav(profile));
  // The sidebar lists /admin pages under "Manage", so the bottom bar's Admin (owner) or Products (catalogue editor) tab is left out of its main list.
  const sideMain = [...main.filter((i) => !i.href.startsWith('/admin')), ...sideExtraNav(profile)];
  const manage = manageNav(profile);
  const ordersPlacement = can(profile, 'orders') ? navPlacement(profile, '/orders') : 'none';

  return (
    <BrandThemeScope view={brand} lockView={!brandSplitAllowed(viewer)} className="min-h-dvh bg-paper transition-colors duration-300 lg:pl-64">
      {/* Full-height column: the nav scrolls on short screens, the account footer (Account, Lock now, Sign out) never leaves the viewport. */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden h-dvh w-64 flex-col border-r border-line bg-surface transition-colors duration-300 lg:flex">
        <div className="shrink-0 px-4 pt-6 pb-7">
          <Link href="/" translate="no" className="font-display inline-block px-3.5 text-2xl font-bold tracking-[-0.04em] lowercase leading-none text-ink" aria-label="INDFURN home">
            indfurn.
          </Link>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
          <SideNav main={sideMain} manage={manage} />
        </div>
        <div className="shrink-0 border-t border-line p-3">
          <div className="flex items-center gap-1">
            <Link href="/account" className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl px-1.5 py-1 transition-colors hover:bg-tint/60" title="Account, Face ID and fingerprint">
              <Avatar name={profile.full_name} src={profile.avatarUrl} />
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block truncate text-sm font-semibold text-ink">{profile.full_name}</span>
                <span className="mt-0.5 block truncate text-xs text-muted">{profile.department && profile.department !== ROLE_LABEL[profile.role] ? `${ROLE_LABEL[profile.role]}, ${profile.department}` : ROLE_LABEL[profile.role]}</span>
              </span>
            </Link>
            <ThemeToggle className="size-11 shrink-0 text-muted hover:text-ink" />
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <LockNowButton className="press flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line bg-paper px-2.5 text-sm font-medium whitespace-nowrap text-ink transition-colors hover:bg-tint">
              <Lock className="size-4 text-muted" aria-hidden /> Lock now
            </LockNowButton>
            <form action={signOut}>
              <button type="submit" className="press flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-line bg-paper px-2.5 text-sm font-medium whitespace-nowrap text-ink transition-colors hover:bg-tint">
                <LogOut className="size-4 text-muted" aria-hidden /> Sign out
              </button>
            </form>
          </div>
        </div>
      </aside>

      <div className="flex min-h-dvh flex-col">
        <TopBar profile={profile} categories={categories} priceMode={viewer.priceMode} customer={viewer.customer} brand={brand} priceLocked={viewer.priceLocked} draftCount={draftCount} ordersPlacement={ordersPlacement} />
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:px-8 md:pt-8 lg:px-10 lg:pb-16">
          <OfflineStrip />
          <PasskeyPrompt userId={profile.id} />
          <DraftKeeper userId={profile.id} ownerDoor={profile.role === 'super_admin'}>
            {children}
          </DraftKeeper>
        </main>
      </div>
      <BottomNav items={main} />
      <Flash />
      <IdleLock userId={profile.id} />
    </BrandThemeScope>
  );
}
