'use client';

import { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { QrCode } from 'lucide-react';
import { getMyCardLink } from '@/app/(internal)/customers/actions';
import type { CardLink } from '@/components/my-card-sheet';
import { Button } from '@/components/ui/button';
import { OFFLINE_ERROR } from '@/lib/net-action';

// Its own chunk, like the account menu's: the QR library stays out of the page's first bundle and is fetched ahead of the tap.
const loadSheet = () => import('@/components/my-card-sheet');
const MyCardSheet = dynamic(() => loadSheet().then((mod) => mod.MyCardSheet), { ssr: false });

/**
 * "Show my card QR" in the /account header: the same full-screen contact QR as the account menu's "Show my card". The page renders
 * it only when `sharesOwnCard(profile)` is true, and `getMyCardLink` refuses everyone else (and Present mode) again on the server.
 */
export function ShowCardButton({ fullName, detail, avatarUrl }: { fullName: string; detail: string | null; avatarUrl: string | null }) {
  const [open, setOpen] = useState(false);
  const [card, setCard] = useState<CardLink>({ url: null, error: null });

  const load = useCallback(() => {
    void loadSheet();
    getMyCardLink()
      .then((res) => setCard(res.ok ? { url: res.data.url, organisation: res.data.organisation, error: null } : { url: null, error: res.error }))
      // a card already loaded still works with no connection
      .catch(() => setCard((c) => (c.url ? c : { url: null, error: navigator.onLine ? 'Unable to load your card. Please try again.' : OFFLINE_ERROR })));
  }, []);

  useEffect(() => {
    const t = setTimeout(load, 800);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setOpen(true);
          load();
        }}
        className="self-start"
      >
        <QrCode aria-hidden /> Show my card QR
      </Button>
      {open ? <MyCardSheet fullName={fullName} detail={detail} avatarUrl={avatarUrl} link={card} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
