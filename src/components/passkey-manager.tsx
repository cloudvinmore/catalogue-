'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Fingerprint, Loader2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { runSafeAction } from '@/lib/net-action';
import { biometricsAvailable, biometricsBlockedReason, enableBiometrics, isRegisteredHere } from '@/lib/webauthn/client';

export type PasskeyItem = { id: string; device_name: string | null; created_at: string; last_used_at: string | null };

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'never');

/** Enable Face ID / fingerprint on THIS device, and see or remove the devices already registered. */
export function PasskeyManager({
  userId,
  items,
  remove,
  embedded = false,
}: {
  userId: string;
  items: PasskeyItem[];
  remove: (id: string) => Promise<{ ok: boolean; error?: string }>;
  /** Inside a settings dialog: no card borders of its own, one hairline between the two blocks. */
  embedded?: boolean;
}) {
  const router = useRouter();
  const [available, setAvailable] = useState<boolean | null>(null);
  const [here, setHere] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    void biometricsAvailable().then(setAvailable);
    setHere(isRegisteredHere(userId));
  }, [userId]);

  async function enable() {
    setBusy(true);
    setMsg(null);
    const res = await enableBiometrics(userId);
    setBusy(false);
    if (res.ok) {
      setHere(true);
      setMsg({ tone: 'ok', text: 'Enabled. Use Face ID or your fingerprint at next sign-in.' });
      router.refresh();
    } else setMsg({ tone: 'error', text: res.error });
  }

  return (
    <div className={embedded ? 'divide-y divide-line' : 'flex flex-col gap-5'}>
      <div className={embedded ? 'pb-5' : 'rounded-card border border-line bg-surface p-5'}>
        <div className="flex items-start gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-paper">
            <Fingerprint className="size-5" />
          </span>
          <div className="min-w-0">
            {embedded ? <h3 className="font-semibold">This device</h3> : <h2 className="font-semibold">Face ID / fingerprint on this device</h2>}
            <p className="text-sm text-muted">
              {here ? 'This device is set up.' : 'Unlock the app in one tap instead of typing your password. Your face or fingerprint never leaves this device.'}
            </p>
          </div>
        </div>
        <div className="mt-4 flex flex-col gap-3">
          <Button onClick={enable} disabled={busy || !available} className="self-start">
            {busy ? <Loader2 className="animate-spin" /> : <Fingerprint />} {here ? 'Add this device again' : 'Turn on Face ID / fingerprint'}
          </Button>
          {available === false ? <p className="text-sm text-muted">{biometricsBlockedReason() ?? 'This device has no Face ID, fingerprint or screen lock set up.'}</p> : null}
          {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
        </div>
      </div>

      <div className={embedded ? undefined : 'rounded-card border border-line bg-surface'}>
        {embedded ? (
          <h3 className="pt-5 pb-2 font-semibold">Your devices</h3>
        ) : (
          <h2 className="border-b border-line px-5 py-3 font-semibold">Your devices</h2>
        )}
        {items.length === 0 ? (
          <p className={embedded ? 'text-sm text-muted' : 'px-5 py-4 text-sm text-muted'}>No devices registered. Your password remains available.</p>
        ) : (
          <ul className="divide-y divide-line">
            {items.map((p) => (
              <li key={p.id} className={embedded ? 'flex items-center gap-3 py-3' : 'flex items-center gap-3 px-5 py-3'}>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{p.device_name ?? 'Unnamed device'}</p>
                  <p className="text-sm text-muted">
                    Added {fmt(p.created_at)}, last used {fmt(p.last_used_at)}
                  </p>
                </div>
                <Button
                  variant="outline"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const res = await runSafeAction(() => remove(p.id));
                      setMsg(res.ok ? { tone: 'ok', text: 'Device removed.' } : { tone: 'error', text: res.error ?? 'Unable to remove the device. Please try again.' });
                      if (res.ok) router.refresh();
                    })
                  }
                >
                  <Trash2 /> Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
