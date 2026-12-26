'use client';

import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { QrCode } from 'lucide-react';
import { QrRejectNotice } from '@/components/qr-reject-notice';
import { QrScanner } from '@/components/qr-scanner';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/form';
import { parsePickupQr } from '@/lib/qr/payload';

export function PickupScanner({ startOpen = true }: { /** False: the camera waits for a tap. */ startOpen?: boolean }) {
  const [camera, setCamera] = useState(startOpen);
  const router = useRouter();
  const [rejected, setRejected] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();
  const hosts = () => (typeof window === 'undefined' ? [] : [window.location.host]);

  function open(text: string, fromCamera: boolean) {
    const token = parsePickupQr(text, hosts());
    if (!token) {
      if (fromCamera) setRejected(true);
      else setError('Pickup code not recognised.');
      return;
    }
    router.push(`/pickup/${token}`);
  }

  return (
    <>
      {rejected ? (
        <QrRejectNotice title="Pickup code not recognised" onScanAgain={() => setRejected(false)}>
          This is not an INDFURN return pickup code. Ask the dealer to open the complaint and show its pickup QR.
        </QrRejectNotice>
      ) : camera ? (
        <div className="flex flex-col gap-3">
          <p className="text-pretty text-muted">Ask the dealer to show the pickup QR on their complaint, and point the camera at it.</p>
          <QrScanner onResult={(t) => open(t, true)} fallbackTitle="Can’t scan?" />
        </div>
      ) : (
        <Button size="lg" onClick={() => setCamera(true)}>
          <QrCode aria-hidden /> Scan a pickup QR
        </Button>
      )}
      {/* The box and its button share one row, so the whole fallback stays clear of the dock. */}
      <form
        className="flex flex-col gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          open(typed, false);
        }}
      >
        <Label htmlFor={inputId}>Type pickup code or link</Label>
        <div className="flex items-center gap-2">
          <Input
            id={inputId}
            className="min-w-0 flex-1"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={`${inputId}-note`}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
          <Button type="submit" variant="outline" className="shrink-0" disabled={!typed.trim()} aria-label="Open pickup">
            Open
          </Button>
        </div>
        <p id={`${inputId}-note`} role={error ? 'alert' : undefined} className={error ? 'text-[13px] font-medium text-danger' : 'text-[13px] text-muted'}>
          {error ?? 'Use this if the camera does not work.'}
        </p>
      </form>
    </>
  );
}
