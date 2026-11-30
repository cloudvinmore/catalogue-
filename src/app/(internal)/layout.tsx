import Link from 'next/link';
import { redirect } from 'next/navigation';
import { LogOut } from 'lucide-react';
import { signOut } from '@/app/login/actions';
import { isInternalRole } from '@/lib/auth/roles';
import { canAccess } from '@/lib/auth/permissions';
import { getBrandView, getCategoryChips, getViewer } from '@/lib/catalogue';
import { manageNav, primaryNav, sideExtraNav } from '@/lib/nav';
import { draftItemCount } from '@/lib/orders';
import { ROLE_LABEL } from '@/lib/types';
import { BottomNav, SideNav } from '@/components/nav-links';
import { PasskeyPrompt } from '@/components/passkey-prompt';
import { TopBar } from '@/components/top-bar';

export default async function InternalLayout({ children }: { children: React.ReactNode }) {
  // Independent reads in parallel; the chips RPC returns nothing to a non-internal session anyway.
  const [viewer, brand] = await Promise.all([getViewer(), getBrandView()]);
  if (!viewer || !isInternalRole(viewer.profile.role)) redirect('/login');
  const { profile } = viewer;
  const categories = canAccess(profile, 'view_catalogue') ? await getCategoryChips(brand) : [];
  // Orders badge: items in the active customer's open draft. Only people who create orders reach this query (never warehouse).
  const draftCount = canAccess(profile, 'create_orders') && viewer.customer ? await draftItemCount(viewer.customer.customerId) : 0;
  const withBadge = (items: ReturnType<typeof primaryNav>) => items.map((i) => (i.icon === 'orders' && draftCount ? { ...i, badge: draftCount } : i));
  const main = withBadge(primaryNav(profile));
  const sideMain = [...main.filter((i) => i.icon !== 'admin'), ...sideExtraNav(profile)];
  const manage = manageNav(profile);

  return (
    <div className="min-h-dvh md:pl-64">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col justify-between border-r border-line bg-paper px-4 py-6 md:flex">
        <div className="flex flex-col gap-8">
          <Link href="/" className="px-3 text-xl font-bold tracking-tight" aria-label="INDFURN home">
            INDFURN
          </Link>
          <SideNav main={sideMain} manage={manage} />
        </div>
        <div className="flex items-center gap-3 rounded-2xl border border-line bg-white p-3">
          <Link href="/account" className="flex min-w-0 flex-1 items-center gap-3" title="My account and Face ID / fingerprint">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-ink text-sm font-semibold text-white">
              {profile.full_name.slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-sm font-semibold">{profile.full_name}</p>
              <p className="truncate text-xs text-muted">{ROLE_LABEL[profile.role]}</p>
            </div>
          </Link>
          <form action={signOut}>
            <button type="submit" aria-label="Sign out" className="flex size-9 items-center justify-center rounded-full text-muted hover:bg-ink/5 hover:text-ink">
              <LogOut className="size-4" />
            </button>
          </form>
        </div>
      </aside>

      <div className="flex min-h-dvh flex-col">
        <TopBar profile={profile} categories={categories} priceMode={viewer.priceMode} customer={viewer.customer} brand={brand} priceLocked={viewer.priceLocked} />
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-5 pb-[calc(6rem+env(safe-area-inset-bottom))] md:px-8 md:pt-7 md:pb-12">
          <PasskeyPrompt userId={profile.id} />
          {children}
        </main>
      </div>
      <BottomNav items={main} />
    </div>
  );
}
