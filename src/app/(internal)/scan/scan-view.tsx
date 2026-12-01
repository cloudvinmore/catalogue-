'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { QrScanner } from '@/components/qr-scanner';
import { Alert } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { parseProductQr } from '@/lib/qr/payload';

/** `then="claim"`: the scanned SKU goes back to the claim form instead of opening the product page. */
export function ScanView({ then = null }: { then?: 'claim' | null }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState('');

  function open(text: string) {
    const sku = parseProductQr(text);
    if (!sku) return setError('That QR code is not an INDFURN product sticker.');
    setError(null);
    router.push(then === 'claim' ? `/claims/new?sku=${encodeURIComponent(sku)}` : `/p/${encodeURIComponent(sku)}`);
  }

  return (
    <>
      <QrScanner onResult={open} continuous />
      {error ? <Alert tone="error">{error}</Alert> : null}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          open(manual);
        }}
      >
        <Input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="Or type a code, like GN-CAF-ALEXA-GRY" className="uppercase" aria-label="SKU" />
        <Button type="submit" variant="dark">
          Open
        </Button>
      </form>
    </>
  );
}
