import Link from 'next/link';
import { LogOut, QrCode, Search } from 'lucide-react';
import { signOut } from '@/app/login/actions';
import { can } from '@/lib/auth/roles';
import { ROLE_LABEL, type SessionProfile } from '@/lib/types';

/** Persistent top bar on every internal screen: home, search, one-tap scanner, account. */
export function TopBar({ profile }: { profile: SessionProfile }) {
  // Catalogue search lands in Milestone 3; until then admin search goes to the product manager.
  const searchAction = can(profile.role, 'manageProducts') ? '/admin/products' : undefined;

  return (
    <header className="sticky top-0 z-30 bg-ink text-white shadow-[0_1px_0_rgba(255,255,255,0.08)]">
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-3 px-4">
        <Link href="/" className="shrink-0 text-lg font-bold tracking-tight">
          INDFURN<span className="text-accent">.</span>
        </Link>

        <form action={searchAction} className="relative min-w-0 flex-1" role="search">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input
            name="q"
            type="search"
            disabled={!searchAction}
            placeholder={searchAction ? 'Search name or SKU' : 'Search opens with the catalogue'}
            aria-label="Search products"
            className="h-10 w-full rounded-md bg-white pr-3 pl-9 text-sm text-ink placeholder:text-muted disabled:bg-white/85"
          />
        </form>

        <Link
          href="/scan"
          aria-label="Scan QR code"
          className="flex size-10 shrink-0 items-center justify-center rounded-md bg-accent text-ink hover:bg-accent-strong"
        >
          <QrCode className="size-5" />
        </Link>

        <div className="hidden shrink-0 text-right leading-tight sm:block">
          <p className="text-sm font-medium">{profile.full_name.split(/\s+/)[0]}</p>
          <p className="text-xs text-white/60">{ROLE_LABEL[profile.role]}</p>
        </div>
        <form action={signOut}>
          <button type="submit" aria-label="Sign out" className="flex size-10 items-center justify-center rounded-md hover:bg-white/10">
            <LogOut className="size-5" />
          </button>
        </form>
      </div>
    </header>
  );
}
