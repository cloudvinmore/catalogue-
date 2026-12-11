'use client';

import { useEffect, useState } from 'react';
import { StatusPill } from '@/components/complaints/status-pill';
import { pickupQrUrl } from '@/lib/qr/payload';

/**
 * The return-pickup QR on a white card of its own: a token only, no prices or names. Drawn in the browser, never fetched from a
 * service. White in every palette, because a scanner needs the contrast.
 */
export function PickupQr({ token, tokenNo }: { token: string; tokenNo: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void import('qrcode')
      .then((Q) => Q.toDataURL(pickupQrUrl(token), { errorCorrectionLevel: 'M', margin: 2, width: 480 }))
      .then((url) => live && setSrc(url))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [token]);

  return (
    <section aria-labelledby="cmp-pickup" className="flex flex-col items-center gap-4 rounded-card border border-line bg-surface p-5 text-center shadow-contact">
      <h2 id="cmp-pickup" className="font-display text-xl font-bold tracking-[-0.02em]">
        Return pickup
      </h2>
      <StatusPill status="APPROVED">Ready for pickup</StatusPill>
      <div className="w-full max-w-[17rem] rounded-card bg-white p-3 shadow-lift">
        {src ? (
          <img src={src} alt="Pickup QR code for the collector to scan" width={248} height={248} className="aspect-square h-auto w-full" />
        ) : (
          <div role="status" className="grid aspect-square place-items-center text-sm text-muted">
            {failed ? 'The QR could not be drawn. Reload this page.' : 'Preparing the QR…'}
          </div>
        )}
      </div>
      <p className="text-lg font-bold tabular-nums" translate="no">
        {tokenNo}
      </p>
      <p className="max-w-xs text-sm text-pretty text-muted">Show this code to the INDFURN collector. It works once.</p>
    </section>
  );
}
