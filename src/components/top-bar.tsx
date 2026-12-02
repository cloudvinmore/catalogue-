import { Suspense } from 'react';
import Link from 'next/link';
import { ScanLine } from 'lucide-react';
import { AccountMenu } from '@/components/account-menu';
import { GlobalSearch } from '@/components/global-search';
import { PresentationControls } from '@/components/presentation-controls';
import { ThemeToggle } from '@/components/theme-toggle';
import { TopBarMark } from '@/components/top-bar-mark';
import type { CategoryChip, PriceMode } from '@/lib/catalogue-shared';
import type { ActiveCustomer } from '@/lib/customer-shared';
import { ROLE_LABEL, type SessionProfile } from '@/lib/types';

/**
 * Ultra-minimal 56px header: geometric brand mark on the left, up to 3 circular icon buttons on the right
 * (Search toggle, QR Scan, Account initials). When a customer visit is active, a slim 36px strip sits directly below.
 */
export function TopBar({
  profile,
  categories,
  priceMode,
  customer,
  brand,
  draftCount = 0,
}: {
  profile: SessionProfile;
  categories: CategoryChip[];
  priceMode: PriceMode | null;
  customer: ActiveCustomer | null;
  brand: string;
  priceLocked: boolean;
  draftCount?: number;
}) {
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur-md transition-colors duration-300">
      <div className="brand-signature-bar hidden h-[2px] w-full bg-gradient-to-r from-primary via-gold to-primary/40" aria-hidden />
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-3 px-4 md:px-8 lg:px-10">
        <Suspense
          fallback={
            <Link href="/" translate="no" className="font-display text-xl font-bold tracking-[-0.04em] lowercase text-ink lg:invisible" aria-label="INDFURN home">
              indfurn.
            </Link>
          }
        >
          <TopBarMark view={brand} />
        </Suspense>
        <div className="flex items-center gap-1">
          {profile.permissions.view_catalogue ? <GlobalSearch categories={categories} /> : null}
          {profile.permissions.view_catalogue ? (
            <Link
              href="/scan"
              aria-label="Scan a QR code"
              title="Scan QR"
              className="flex size-10 items-center justify-center rounded-full text-ink transition-colors hover:bg-tint"
            >
              <ScanLine className="size-[19px]" strokeWidth={1.6} />
            </Link>
          ) : null}
          <ThemeToggle />
          <AccountMenu fullName={profile.full_name} role={ROLE_LABEL[profile.role]} department={profile.department} />
        </div>
      </div>
      {priceMode && customer ? <PresentationControls customer={customer} brand={brand} draftCount={draftCount} /> : null}
    </header>
  );
}
