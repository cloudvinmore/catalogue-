'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { QrRejectNotice } from '@/components/qr-reject-notice';
import { QrScanner } from '@/components/qr-scanner';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { parsePickupQr } from '@/lib/qr/payload';

export function PickupScanner() {
  const router = useRouter();
  const [rejected, setRejected] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const hosts = () => (typeof window === 'undefined' ? [] : [window.location.host]);

  function open(text: string, fromCamera: boolean) {
    const token = parsePickupQr(text, hosts());
    if (!token) {
      if (fromCamera) setRejected(true);
      else setError('That is not an INDFURN pickup code.');
      return;
    }
    router.push(`/pickup/${token}`);
  }

  return (
    <>
      {rejected ? (
        <QrRejectNotice title="Not a pickup QR code" onScanAgain={() => setRejected(false)}>
          This code is not an INDFURN return pickup. Ask the dealer to open the complaint and show its pickup QR.
        </QrRejectNotice>
      ) : (
        <QrScanner onResult={(t) => open(t, true)} />
      )}
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          open(typed, false);
        }}
      >
        <Field label="Or paste the pickup link" hint="Use Scan from photo / screenshot if the camera won't open, or paste a pickup link shared by the office." error={error ?? undefined}>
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
