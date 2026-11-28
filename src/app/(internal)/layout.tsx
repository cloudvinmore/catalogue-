import { redirect } from 'next/navigation';
import { isInternalRole } from '@/lib/auth/roles';
import { getBrandView, getCategoryChips, getViewer } from '@/lib/catalogue';
import { TopBar } from '@/components/top-bar';

export default async function InternalLayout({ children }: { children: React.ReactNode }) {
  // Independent reads in parallel; the chips RPC returns nothing to a non-internal session anyway.
  const [viewer, categories] = await Promise.all([getViewer(), getBrandView().then(getCategoryChips)]);
  if (!viewer || !isInternalRole(viewer.profile.role)) redirect('/login');

  return (
    <div className="flex min-h-dvh flex-col">
      <TopBar profile={viewer.profile} categories={categories} priceMode={viewer.priceMode} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5">{children}</main>
    </div>
  );
}
