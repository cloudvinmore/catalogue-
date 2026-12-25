import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { LogOut } from 'lucide-react';
import { requireDealerContext } from '@/lib/dealer/context';
import { dealerComplaintsOpen } from '@/lib/dealer/features';
import { dealerBellCount } from '@/lib/notifications/inbox';
import { DEALER_METADATA } from '@/lib/dealer/metadata';
import { DEALER_TERMS_VERSION } from '@/lib/dealer/shared';
import { AlertsBell } from '@/components/alerts-bell';
import { PendingCountProvider, PendingSeed } from '@/components/pending-count';
import { DealerAvatar } from '@/components/dealer/dealer-avatar';
import { DealerDock } from '@/components/dealer/dock';
import { DealerPromoNavLink } from '@/components/dealer/promo-nav-link';
import { DealerShield } from '@/components/dealer/shield';
import { getDealerViewer } from '@/lib/dealer/viewer';
import { WishlistProvider } from '@/components/dealer/wishlist';
import { Flash } from '@/components/flash';
import { dealerWishlistIds } from '@/lib/dealer/wishlist';
import { NavProgress } from '@/components/nav-progress';
import { NotificationBridge } from '@/components/notification-bridge';
import { PhotoLinkRecovery } from '@/components/photo-link-recovery';
import { Button } from '@/components/ui/button';
import { WakeConnection } from '@/components/wake-connection';
import { preconnectPhotoHost } from '@/lib/photo-host';
import { STAFF_AVATAR_BUCKET } from '@/lib/staff-card';
import { signMediaPaths } from '@/lib/storage-urls';
import { dealerSignOut } from './actions';

export const metadata: Metadata = DEALER_METADATA;
export const dynamic = 'force-dynamic';

/** The dealer shell. Deliberately its own: none of the staff chrome, navigation, search or links. */
export default async function DealerAppLayout({ children }: { children: React.ReactNode }) {
  preconnectPhotoHost();
  const { profile, context } = await requireDealerContext();
  // The tabs appear once the terms are accepted: before that every one of them would lead back to the terms.
  const ready = context?.me.terms_version === DEALER_TERMS_VERSION;
  // The header's face: a team login's photo, else the firm's logo, else initials. Signed with the dealer's own session.
  const photoPath = context?.me.role === 'dealer_staff' ? context.me.avatar_url : null;
  const logoPath = context?.org.firm_logo_path;
  // The header's Bell is for the complaint loop, so both dealer roles get it only while complaints are open for the firm.
  const [urls, complaints, saved, viewer] = await Promise.all([
    ready ? signMediaPaths(STAFF_AVATAR_BUCKET, [photoPath, logoPath].filter((p): p is string => !!p)) : ({} as Record<string, string>),
    ready ? dealerComplaintsOpen() : false,
    // This login's hearts, once for every screen.
    ready ? dealerWishlistIds() : null,
    ready ? getDealerViewer() : null,
  ]);
  const showPromoNav = Boolean(viewer && viewer.promoOpen && viewer.promoCount > 0);

  return (
    // `dealer-guard`: no printing, no photo menu or drag, and no text selection while a price is on screen (globals.css).
    <div className="dealer-guard min-h-dvh bg-paper">
      <DealerShield />
      <NavProgress />
      <PhotoLinkRecovery />
      <WakeConnection />
      {ready ? <NotificationBridge /> : null}
      {/* Never polls (`initial` null): the number follows server renders, which NotificationBridge asks for when an alert arrives. */}
      <PendingCountProvider initial={null}>
        {ready && complaints ? (
          <Suspense fallback={null}>
            <DealerBellSeed profileId={profile.id} />
          </Suspense>
        ) : null}
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-full focus:bg-surface focus:px-4 focus:py-2">
          Skip to content
        </a>
        <header className="glass sticky top-0 z-30 border-b border-line/70 pt-[env(safe-area-inset-top)]">
          <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-3 px-4 md:px-8">
            <Link href="/dealer" className="font-wordmark inline-flex min-h-11 items-center text-lg" translate="no">
              INDFURN
            </Link>
            {ready && context ? (
              <div className="flex items-center gap-1.5">
                {showPromoNav ? <DealerPromoNavLink label={viewer?.promoTitle} /> : null}
                {complaints ? <AlertsBell userId={profile.id} alerts note="Know at once when INDFURN updates a complaint." /> : null}
                <Link href="/dealer/account" aria-label="Settings" title="Settings" className="press-sm -mr-0.5 grid size-11 place-items-center rounded-full">
                  <DealerAvatar name={context.org.firm} photo={photoPath ? urls[photoPath] : null} logo={logoPath ? urls[logoPath] : null} />
                </Link>
              </div>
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
        <main id="main" className="mx-auto w-full max-w-5xl overflow-x-clip px-4 pt-6 pb-[calc(7rem+env(safe-area-inset-bottom))] has-[[data-task-bar=always]]:pb-[calc(10rem+env(safe-area-inset-bottom))] md:px-8 md:pt-8">
          {context ? (
            <WishlistProvider initial={saved}>{children}</WishlistProvider>
          ) : (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <h1 className="font-display text-[28px] leading-[1.1] sm:text-[32px]">Access unavailable</h1>
              <p className="max-w-sm text-sm text-pretty text-muted">Please contact your INDFURN salesperson.</p>
            </div>
          )}
        </main>
        {ready && context ? <DealerDock owner={context.me.role === 'dealer_owner'} complaints={complaints && context.me.role === 'dealer_staff'} /> : null}
        <Flash />
      </PendingCountProvider>
    </div>
  );
}

/** Streamed after the dealer shell paints so the header Bell never blocks navigation. */
async function DealerBellSeed({ profileId }: { profileId: string }) {
  const bell = await dealerBellCount(profileId);
  return <PendingSeed bell={bell} at={Date.now()} />;
}
