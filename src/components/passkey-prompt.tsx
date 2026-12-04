'use client';

import { useEffect, useState } from 'react';
import { Fingerprint, Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { biometricsAvailable, dismissedKey, enableBiometrics, isRegisteredHere } from '@/lib/webauthn/client';

/** Dismissible one-time offer after signing in: only on devices that can do it and have not been set up or dismissed. */
export function PasskeyPrompt({ userId }: { userId: string }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void biometricsAvailable().then((ok) => {
      if (live && ok && !isRegisteredHere(userId) && window.localStorage.getItem(dismissedKey(userId)) !== '1') setShow(true);
    });
    return () => {
      live = false;
    };
  }, [userId]);

  if (!show) return null;

  async function enable() {
    setBusy(true);
    setError(null);
    const res = await enableBiometrics(userId);
    setBusy(false);
    if (res.ok) setShow(false);
    else setError(res.error);
  }

  return (
    <div className="mb-5 flex items-start gap-3 rounded-card border border-line bg-surface p-4">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-paper">
        <Fingerprint className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Unlock faster with Face ID or fingerprint</p>
        <p className="text-sm text-muted">Skip typing your password on this device.</p>
        {error ? <p className="mt-1 text-sm text-danger">{error}</p> : null}
        <div className="mt-3 flex gap-2">
          <Button size="sm" onClick={enable} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : null} Enable on this device
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              window.localStorage.setItem(dismissedKey(userId), '1');
              setShow(false);
            }}
          >
            Not now
          </Button>
        </div>
      </div>
      <button
        type="button"
        aria-label="Dismiss"
        className="rounded-full p-1.5 text-muted hover:bg-ink/5"
        onClick={() => {
          window.localStorage.setItem(dismissedKey(userId), '1');
          setShow(false);
        }}
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
