import type { Metadata } from 'next';
import Link from 'next/link';
import { LogOut } from 'lucide-react';
import { requireDealer } from '@/lib/auth/session';
import { getDealerContext } from '@/lib/dealer/context';
import { dealerComplaintsOpen } from '@/lib/dealer/features';
import { DEALER_METADATA } from '@/lib/dealer/metadata';
import { DEALER_TERMS_VERSION } from '@/lib/dealer/shared';
import { DealerAvatar } from '@/components/dealer/dealer-avatar';
import { DealerDock } from '@/components/dealer/dock';
import { DealerShield } from '@/components/dealer/shield';
import { NavProgress } from '@/components/nav-progress';
import { NotificationBridge } from '@/components/notification-bridge';
import { Button } from '@/components/ui/button';
import { STAFF_AVATAR_BUCKET } from '@/lib/staff-card';
import { signMediaPaths } from '@/lib/storage-urls';
import { dealerSignOut } from './actions';

export const metadata: Metadata = DEALER_METADATA;
export const dynamic = 'force-dynamic';

/** The dealer shell. Deliberately its own: none of the staff chrome, navigation, search or links. */
export default async function DealerAppLayout({ children }: { children: React.ReactNode }) {
  await requireDealer();
  const context = await getDealerContext();
  // The tabs appear once the terms are accepted: before that every one of them would lead back to the terms.
  const ready = context?.me.terms_version === DEALER_TERMS_VERSION;
  // The header's face: a team login's photo, else the firm's logo, else initials. Signed with the dealer's own session.
  const photoPath = context?.me.role === 'dealer_staff' ? context.me.avatar_url : null;
  const logoPath = context?.org.firm_logo_path;
  // Only a team login has a Complaints tab, so only it asks.
  const [urls, complaints] = await Promise.all([
    ready ? signMediaPaths(STAFF_AVATAR_BUCKET, [photoPath, logoPath].filter((p): p is string => !!p)) : ({} as Record<string, string>),
    ready && context?.me.role === 'dealer_staff' ? dealerComplaintsOpen() : false,
  ]);

  return (
    // `dealer-guard`: no printing, no photo menu or drag, and no text selection while a price is on screen (globals.css).
    <div className="dealer-guard min-h-dvh bg-paper">
      <DealerShield />
      <NavProgress />
      {ready ? <NotificationBridge /> : null}
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-full focus:bg-surface focus:px-4 focus:py-2">
        Skip to content
      </a>
      <header className="glass sticky top-0 z-30 border-b border-line/70 pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-3 px-4 md:px-8">
          <Link href="/dealer" className="font-wordmark inline-flex min-h-11 items-center text-lg" translate="no">
            INDFURN
          </Link>
          {ready && context ? (
            <Link href="/dealer/account" aria-label="Your account" className="press-sm -mr-0.5 grid size-11 place-items-center rounded-full">
              <DealerAvatar name={context.org.firm} photo={photoPath ? urls[photoPath] : null} logo={logoPath ? urls[logoPath] : null} />
            </Link>
          ) : (
            // Before the terms are accepted (or without access) there is no account page to hold Sign out.
            <form action={dealerSignOut}>
              <Button type="submit" variant="ghost" size="icon" aria-label="Sign out">
                <LogOut aria-hidden />
              </Button>
            </form>
          )}
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-5xl overflow-x-clip px-4 pt-6 pb-[calc(7rem+env(safe-area-inset-bottom))] md:px-8 md:pt-8">
        {context ? (
          children
        ) : (
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <h1 className="font-display text-[32px] leading-tight font-medium">Access is not available</h1>
            <p className="max-w-sm text-sm text-pretty text-muted">Contact your INDFURN salesperson, then sign in again.</p>
          </div>
        )}
      </main>
      {ready && context ? <DealerDock owner={context.me.role === 'dealer_owner'} complaints={complaints} /> : null}
    </div>
  );
}
