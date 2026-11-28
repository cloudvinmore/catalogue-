'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Alert } from '@/components/ui/card';

/**
 * Camera QR scanner (html5-qrcode, rear camera). Calls onResult for each distinct decode.
 * `continuous` keeps scanning after a hit (warehouse); otherwise the parent unmounts it.
 */
export function QrScanner({
  onResult,
  continuous = false,
  className,
}: {
  onResult: (text: string) => void;
  continuous?: boolean;
  className?: string;
}) {
  const id = useId().replace(/:/g, '');
  const elementId = `qr-${id}`;
  const onResultRef = useRef(onResult);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    onResultRef.current = onResult;
  }, [onResult]);

  useEffect(() => {
    let cancelled = false;
    let lastText = '';
    let lastAt = 0;
    let scanner: import('html5-qrcode').Html5Qrcode | null = null;

    (async () => {
      const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode');
      if (cancelled) return;
      scanner = new Html5Qrcode(elementId, { formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE], verbose: false });
      try {
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: (w, h) => { const s = Math.floor(Math.min(w, h) * 0.7); return { width: s, height: s }; } },
          (text) => {
            const now = Date.now();
            if (text === lastText && now - lastAt < 2500) return; // de-duplicate repeated frames
            lastText = text;
            lastAt = now;
            onResultRef.current(text);
            if (!continuous && scanner?.isScanning) void scanner.pause(true);
          },
          () => {},
        );
        if (cancelled && scanner.isScanning) await scanner.stop();
      } catch (e) {
        if (!cancelled) {
          const msg = e instanceof Error ? e.message : String(e);
          setError(
            /permission|notallowed/i.test(msg)
              ? 'Camera access is blocked. Allow camera for this site in your browser settings, or type the code instead.'
              : 'Camera could not start. Type the code instead.',
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      const s = scanner;
      if (s) {
        (async () => {
          try {
            if (s.isScanning) await s.stop();
            s.clear();
          } catch {
            /* already stopped */
          }
        })();
      }
    };
  }, [elementId, continuous]);

  return (
    <div className={className}>
      <div id={elementId} className="overflow-hidden rounded-lg bg-ink [&_video]:!w-full [&_video]:object-cover" />
      {error ? <Alert tone="error" className="mt-2">{error}</Alert> : null}
    </div>
  );
}
