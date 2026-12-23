'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { QrCode } from 'lucide-react';
import { QrRejectNotice } from '@/components/qr-reject-notice';
import { QrScanner } from '@/components/qr-scanner';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { parsePickupQr } from '@/lib/qr/payload';

export function PickupScanner({ startOpen = true }: { /** False: the camera waits for a tap. */ startOpen?: boolean }) {
  const [camera, setCamera] = useState(startOpen);
  const router = useRouter();
  const [rejected, setRejected] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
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
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          open(typed, false);
        }}
      >
        <Field label="Type pickup code or link" hint="Use this if the camera does not work." error={error ?? undefined}>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
        </Field>
        <div>
          <Button type="submit" variant="outline" disabled={!typed.trim()}>
            Open pickup
          </Button>
        </div>
      </form>
    </>
  );
}
