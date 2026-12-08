import type { Metadata } from 'next';
import Link from 'next/link';
import { LogOut, User } from 'lucide-react';
import { requireDealer } from '@/lib/auth/session';
import { getDealerContext } from '@/lib/dealer/context';
import { DEALER_METADATA } from '@/lib/dealer/metadata';
import { Button, buttonVariants } from '@/components/ui/button';
import { dealerSignOut } from './actions';

export const metadata: Metadata = DEALER_METADATA;
export const dynamic = 'force-dynamic';

/** The dealer shell. Deliberately its own: none of the staff chrome, navigation, search or links. */
export default async function DealerAppLayout({ children }: { children: React.ReactNode }) {
  await requireDealer();
  const context = await getDealerContext();

  return (
    <div className="min-h-dvh bg-paper">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-full focus:bg-surface focus:px-4 focus:py-2">
        Skip to content
      </a>
      <header className="glass sticky top-0 z-30 border-b border-line/70 pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-14 w-full max-w-3xl items-center justify-between gap-3 px-4 md:px-8">
          <Link href="/dealer" className="font-wordmark inline-flex min-h-11 items-center text-lg" translate="no">
            INDFURN
          </Link>
          <nav aria-label="Dealer" className="flex items-center gap-1">
            <Link href="/dealer/account" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
              <User aria-hidden /> Account
            </Link>
            <form action={dealerSignOut}>
              <Button type="submit" variant="ghost" size="icon" aria-label="Sign out">
                <LogOut aria-hidden />
              </Button>
            </form>
          </nav>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-3xl px-4 pt-6 pb-[calc(4rem+env(safe-area-inset-bottom))] md:px-8 md:pt-8">
        {context ? (
          children
        ) : (
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <h1 className="font-display text-[32px] leading-tight font-medium">Access is not available</h1>
            <p className="max-w-sm text-sm text-pretty text-muted">Contact your INDFURN salesperson, then sign in again.</p>
          </div>
        )}
      </main>
    </div>
  );
}
