'use client';

import { useEffect, useState } from 'react';
import { Download, Share2 } from 'lucide-react';
import { StatusPill } from '@/components/complaints/status-pill';
import { Button } from '@/components/ui/button';
import { ticketLabel } from '@/lib/complaints/shared';
import { pickupQrUrl } from '@/lib/qr/payload';
import { TicketNo } from '@/components/complaints/ticket-no';

/** The QR with its complaint number underneath, as one PNG a collector can scan from a chat. No link text. */
async function pickupImage(qrDataUrl: string, tokenNo: string): Promise<File | null> {
  const img = new Image();
  img.src = qrDataUrl;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 560;
  canvas.height = 640;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 40, 30, 480, 480);
  ctx.fillStyle = '#000';
  ctx.textAlign = 'center';
  ctx.font = '700 38px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(ticketLabel(tokenNo), 280, 566, 520);
  ctx.font = '400 24px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('INDFURN return pickup', 280, 606);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  return blob ? new File([blob], `${tokenNo}-pickup.png`, { type: 'image/png' }) : null;
}

function download(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * The return-pickup QR on a white card of its own: a token only, no prices or names. Drawn in the browser, never fetched from a
 * service. White in every palette, because a scanner needs the contrast.
 */
export function PickupQr({ token, tokenNo }: { token: string; tokenNo: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // Drawn ahead of the tap: a phone only opens its share sheet straight from one.
  const [file, setFile] = useState<File | null>(null);
  const [canShare, setCanShare] = useState(false);
  useEffect(() => {
    let live = true;
    void import('qrcode')
      .then((Q) => Q.toDataURL(pickupQrUrl(token), { errorCorrectionLevel: 'M', margin: 2, width: 480 }))
      .then(async (url) => {
        if (!live) return;
        setSrc(url);
        const png = await pickupImage(url, tokenNo).catch(() => null);
        if (!live || !png) return;
        setFile(png);
        setCanShare(typeof navigator.share === 'function' && Boolean(navigator.canShare?.({ files: [png] })));
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [token, tokenNo]);

  async function share(png: File) {
    try {
      await navigator.share({ files: [png] });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) download(png);
    }
  }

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
            {failed ? 'Unable to display the QR code. Please refresh the page.' : 'Preparing the QR…'}
          </div>
        )}
      </div>
      <p className="text-lg font-bold tabular-nums" translate="no">
        <TicketNo no={tokenNo} />
      </p>
      <p className="max-w-xs text-sm text-pretty text-muted">Present this code to the INDFURN driver. It is valid once.</p>
      {file ? (
        <Button type="button" variant="outline" size="lg" onClick={() => (canShare ? void share(file) : download(file))}>
          {canShare ? <Share2 aria-hidden /> : <Download aria-hidden />}
          {canShare ? 'Share QR' : 'Download QR'}
        </Button>
      ) : null}
    </section>
  );
}
