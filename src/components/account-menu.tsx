'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { Fingerprint, Lock, QrCode } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { SETTLE } from '@/components/motion/presets';
import { LockNowButton } from '@/components/locked-note';
import { getMyCardLink } from '@/app/(internal)/customers/actions';
import type { CardLink } from '@/components/my-card-sheet';
import { Avatar } from '@/components/avatar';
import { cn } from '@/lib/utils';

// Its own chunk: the QR code library stays out of every page's first bundle. Fetched ahead of the tap (see below).
const loadSheet = () => import('@/components/my-card-sheet');
const MyCardSheet = dynamic(() => loadSheet().then((mod) => mod.MyCardSheet), { ssr: false });

/**
 * Every screen size: the signed-in person's portrait, name and department, Show my card (only for people who hand out their
 * public card: `sharesOwnCard`), Account (Face ID) and Lock now. Sign out is its own top-bar button.
 */
export function AccountMenu({
  fullName,
  role,
  department,
  avatarUrl,
  showCard = false,
}: {
  fullName: string;
  role: string;
  department: string | null;
  avatarUrl: string | null;
  showCard?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  /*
   * "Show my card" is used face to face, so nothing is fetched on the tap: the sheet's code and the link are loaded shortly
   * after the app opens and checked again whenever this menu opens ("Regenerate QR" changes it). The link is kept in this
   * component only, which goes away on sign out.
   */
  const [card, setCard] = useState<CardLink>({ url: null, error: null });
  const loadCard = useCallback(() => {
    void loadSheet();
    getMyCardLink()
      .then((res) => setCard(res.ok ? { url: res.data.url, organisation: res.data.organisation, error: null } : { url: null, error: res.error }))
      .catch(() =>
        // a card already loaded still works with no connection
        setCard((c) => (c.url ? c : { url: null, error: navigator.onLine ? 'Your card could not be loaded. Try again.' : 'You appear offline. Your card needs a connection.' })),
      );
  }, []);
  useEffect(() => {
    if (!showCard) return;
    const t = setTimeout(loadCard, 1500);
    return () => clearTimeout(t);
  }, [showCard, loadCard]);
  useEffect(() => {
    if (showCard && (open || cardOpen)) loadCard();
  }, [showCard, open, cardOpen, loadCard]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={`Account, ${fullName}`}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="press flex size-11 items-center justify-center rounded-full"
      >
        <Avatar name={fullName} src={avatarUrl} className="size-9 sm:size-11" />
      </button>
      <AnimatePresence>
      {open ? (
        <m.div
          initial={{ opacity: 0, scale: 0.96, y: -4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.98, y: -2, transition: { duration: 0.14 } }}
          transition={SETTLE}
          className="absolute top-full right-0 z-50 mt-2 w-64 origin-top-right rounded-card border border-line bg-surface p-2 shadow-float"
        >
          <div className="border-b border-line px-3 pt-2 pb-3">
            <p className="font-semibold text-ink">{fullName}</p>
            <p className="text-xs text-muted">{role}</p>
            {department && department !== role ? <p className="text-xs text-muted">{department}</p> : null}
          </div>
          {showCard ? (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setCardOpen(true);
              }}
              className="mt-1 flex min-h-11 w-full items-center gap-2.5 rounded-panel px-3 text-sm font-medium text-ink hover:bg-tint/60"
            >
              <QrCode className="size-4 text-muted" aria-hidden /> Show my card
            </button>
          ) : null}
          <Link href="/account" onClick={() => setOpen(false)} className={cn('flex min-h-11 w-full items-center gap-2.5 rounded-panel px-3 text-sm font-medium text-ink hover:bg-tint/60', !showCard && 'mt-1')}>
            <Fingerprint className="size-4 text-muted" /> Account, Face ID and fingerprint
          </Link>
          <LockNowButton className="flex min-h-11 w-full items-center gap-2.5 rounded-panel px-3 text-sm font-medium text-ink hover:bg-tint/60">
            <Lock className="size-4 text-muted" aria-hidden /> Lock now
          </LockNowButton>
        </m.div>
      ) : null}
      </AnimatePresence>
      {showCard && cardOpen ? <MyCardSheet fullName={fullName} detail={department && department !== role ? `${role}, ${department}` : role} avatarUrl={avatarUrl} link={card} onClose={() => setCardOpen(false)} /> : null}
    </div>
  );
}
