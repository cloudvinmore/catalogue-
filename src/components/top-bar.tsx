import Link from 'next/link';
import { LogOut, QrCode, UserRound } from 'lucide-react';
import { signOut } from '@/app/login/actions';
import { GlobalSearch } from '@/components/global-search';
import { PriceModeToggle } from '@/components/price-mode-toggle';
import type { CategoryChip, PriceMode } from '@/lib/catalogue-shared';
import { ROLE_LABEL, type SessionProfile } from '@/lib/types';

/**
 * Persistent bar on every internal screen: home, live search with category chips,
 * one-tap scanner, account. Sales/admin get a second row with the active-customer slot
 * (wired in M4) and the price view toggle.
 */
export function TopBar({
  profile,
  categories,
  priceMode,
}: {
  profile: SessionProfile;
  categories: CategoryChip[];
  priceMode: PriceMode | null;
}) {
  return (
    <header className="sticky top-0 z-30 bg-ink text-white">
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-2 px-4 sm:gap-3">
        <Link href="/" className="shrink-0 text-lg font-bold tracking-tight" aria-label="INDFURN home">
          <span className="hidden sm:inline">INDFURN</span>
          <span className="sm:hidden">IF</span>
          <span className="text-accent">.</span>
        </Link>

        <GlobalSearch categories={categories} />

        <Link
          href="/scan"
          aria-label="Scan QR code"
          className="flex size-10 shrink-0 items-center justify-center rounded-md bg-accent text-ink hover:bg-accent-strong"
        >
          <QrCode className="size-5" />
        </Link>

        <div className="hidden shrink-0 text-right leading-tight md:block">
          <p className="text-sm font-medium">{profile.full_name.split(/\s+/)[0]}</p>
          <p className="text-xs text-white/60">{ROLE_LABEL[profile.role]}</p>
        </div>
        <form action={signOut}>
          <button type="submit" aria-label="Sign out" className="flex size-10 items-center justify-center rounded-md hover:bg-white/10">
            <LogOut className="size-5" />
          </button>
        </form>
      </div>

      {priceMode ? (
        <div className="border-t border-white/10 bg-ink-2">
          <div className="mx-auto flex h-10 w-full max-w-6xl items-center justify-between gap-2 px-4">
            {/* Active customer context pill — M4 replaces this slot with the live session customer. */}
            <span
              aria-disabled="true"
              title="Customer visits arrive in the next update"
              className="flex min-w-0 items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-xs text-white/75"
            >
              <UserRound className="size-3.5 shrink-0" />
              <span className="truncate">No customer selected</span>
            </span>
            <PriceModeToggle mode={priceMode} />
          </div>
        </div>
      ) : null}
    </header>
  );
}
