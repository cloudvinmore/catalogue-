'use client';

import { useEffect, useState } from 'react';
import { pickupQrUrl } from '@/lib/qr/payload';

/** The return-pickup QR: a token only, no prices or names. Drawn in the browser, never fetched from a service. */
export function PickupQr({ token }: { token: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void import('qrcode')
      .then((Q) => Q.toDataURL(pickupQrUrl(token), { errorCorrectionLevel: 'M', margin: 2, width: 320 }))
      .then((url) => live && setSrc(url))
      .catch(() => live && setSrc(null));
    return () => {
      live = false;
    };
  }, [token]);
  return src ? (
    <img src={src} alt="Pickup QR code for the collector to scan" width={224} height={224} className="size-56 rounded-card border border-line bg-white p-1" />
  ) : (
    <div role="status" className="grid size-56 place-items-center rounded-card border border-line bg-tint text-sm text-muted">
      Preparing the QR…
    </div>
  );
}
