'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Loader2, X } from 'lucide-react';
import { getMyCardLink } from '@/app/(internal)/customers/actions';
import { Avatar } from '@/components/avatar';

/**
 * "Show my card": the salesperson's public card (`/id/<token>`) as one large QR, full screen on `scrim`, for a contact
 * exchange across the stand. The visitor's camera opens the card, which saves the contact (vCard). The QR is the only
 * link: nothing here points into the app. Opened from the account menu, never for the owner, Digital Marketing, the
 * driver or in Present mode (`sharesOwnCard`; `getMyCardLink` refuses them again on the server).
 */
export function MyCardSheet({ fullName, detail, avatarUrl, onClose }: { fullName: string; detail: string | null; avatarUrl: string | null; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  useEffect(() => {
    let live = true;
    getMyCardLink()
      .then((res) => {
        if (!live) return;
        if (res.ok) setUrl(res.data.url);
        else setError(res.error);
      })
      .catch(() => live && setError(navigator.onLine ? 'Your card could not be loaded. Try again.' : 'You appear offline. Your card needs a connection.'));
    return () => {
      live = false;
    };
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
              <CardQr text={url} label={`QR code to save ${fullName}'s contact`} />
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

/** The card link as one SVG path: sharp at any size, ink on white with the standard 4-module quiet zone. */
function CardQr({ text, label }: { text: string; label: string }) {
  const { path, size } = useMemo(() => {
    const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
    let d = '';
    for (let row = 0; row < modules.size; row++) {
      for (let col = 0; col < modules.size; col++) if (modules.get(row, col)) d += `M${col} ${row}h1v1h-1z`;
    }
    return { path: d, size: modules.size };
  }, [text]);

  return (
    <svg viewBox={`-4 -4 ${size + 8} ${size + 8}`} role="img" aria-label={label} shapeRendering="crispEdges" className="fade-in size-full text-ink">
      <path d={path} fill="currentColor" />
    </svg>
  );
}
