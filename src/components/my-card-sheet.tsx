'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { Avatar } from '@/components/avatar';
import { CARD_QR_QUIET, cardQr } from '@/lib/qr/card-qr';

/** The signed-in person's card link as the account menu has it: loading while both are null. */
export type CardLink = { url: string | null; organisation?: string; error: string | null };

/**
 * "Show my card": the salesperson's public card (`/id/<token>`) as one large QR, full screen on `scrim`, for a contact
 * exchange across the stand. The visitor's camera opens the card, which saves the contact (vCard). The QR is the only
 * link: nothing here points into the app. Opened from the account menu, never for the owner, Digital Marketing, the
 * driver or in Present mode (`sharesOwnCard`; `getMyCardLink` refuses them again on the server).
 */
export function MyCardSheet({ fullName, detail, avatarUrl, link, onClose }: { fullName: string; detail: string | null; avatarUrl: string | null; link: CardLink; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { url, error } = link;

  useLayoutEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-label={`${fullName}, contact card QR`}
      onClose={onClose}
      className="fade-in fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-y-auto overscroll-contain bg-scrim p-0 text-on-scrim backdrop:bg-scrim"
    >
      <div className="flex min-h-full flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
        <div className="flex justify-end px-3 py-2">
          <button
            type="button"
            aria-label="Close"
            onClick={() => dialog.current?.close()}
            className="press-sm flex size-11 items-center justify-center rounded-full text-on-scrim hover:bg-on-scrim/12 focus-visible:outline-on-scrim"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>

        <div className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-6 px-6 pb-10 text-center">
          <div className="flex flex-col items-center gap-3">
            <Avatar name={fullName} src={avatarUrl} className="size-20 text-base ring-on-scrim/25" />
            <div>
              <h2 className="font-display text-[32px] leading-tight font-semibold text-balance break-words">{fullName}</h2>
              {detail ? <p className="mt-1 text-sm text-on-scrim/70">{detail}</p> : null}
            </div>
          </div>

          <div className="flex aspect-square w-[min(78vw,340px)] items-center justify-center rounded-gallery bg-surface p-2 shadow-float">
            {url ? (
              <CardQr text={url} organisation={link.organisation} label={`QR code to save ${fullName}'s contact`} />
            ) : error ? (
              <p role="alert" className="px-4 text-sm font-medium text-ink">
                {error}
              </p>
            ) : (
              <Loader2 className="size-6 animate-spin text-muted" aria-label="Loading your card" />
            )}
          </div>

          <p className="max-w-[28ch] text-base text-balance text-on-scrim/80">Scan with your phone camera to save my contact.</p>
        </div>
      </div>
    </dialog>
  );
}

/** The card link in the Staff ID QR style: one SVG path, sharp at any size, with the company emblem in the middle. */
function CardQr({ text, organisation, label }: { text: string; organisation?: string; label: string }) {
  const { path, size, badge, emblems } = useMemo(() => cardQr(text, organisation), [text, organisation]);
  // A company whose emblem file has not been added yet falls through to the INDFURN one.
  const [failed, setFailed] = useState(0);
  const emblem = emblems[failed];

  return (
    <svg viewBox={`${-CARD_QR_QUIET} ${-CARD_QR_QUIET} ${size + 2 * CARD_QR_QUIET} ${size + 2 * CARD_QR_QUIET}`} role="img" aria-label={label} className="fade-in size-full">
      <path d={path} fill="#000000" fillRule="evenodd" />
      {badge && emblem ? <image key={emblem} href={emblem} x={badge.emblem.at} y={badge.emblem.at} width={badge.emblem.side} height={badge.emblem.side} onError={() => setFailed((i) => i + 1)} /> : null}
    </svg>
  );
}
