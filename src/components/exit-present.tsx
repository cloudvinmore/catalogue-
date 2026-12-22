'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Loader2, Lock } from 'lucide-react';
import { exitPresentMode } from '@/app/(internal)/actions';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { PRESENT_EXPIRED_PATH } from '@/lib/present-shared';

/**
 * The one way out of a presented screen: one normal tap on Exit opens a sheet that asks for the password of the account that is
 * signed in. Right: the staff screens come back (a full reload). Wrong: the server counts it and says how many tries are left;
 * the fifth in 15 minutes signs the person out instead (fail-closed) and this goes to the sign-in door it names.
 */
export function ExitPresent() {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const formId = useId();

  function close() {
    setOpen(false);
    setPassword('');
    setError('');
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!password) {
      setError('Enter your password.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await exitPresentMode(password);
      if (res.ok) {
        window.location.reload(); // the staff shell and the staff view come back; stay busy until it does
        return;
      }
      if (res.signedOut) {
        window.location.assign(res.redirectTo);
        return;
      }
      setPassword('');
      setError(res.attemptsLeft === undefined ? res.error : `${res.error}. ${res.attemptsLeft} ${res.attemptsLeft === 1 ? 'attempt' : 'attempts'} remaining.`);
    } catch {
      setError('Unable to check your password. Check your connection and try again.');
    }
    setBusy(false);
    requestAnimationFrame(() => field.current?.focus());
  }

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Lock strokeWidth={1.8} aria-hidden /> Exit
      </Button>
      <FloatingDialog
        open={open}
        onClose={close}
        title="End presentation"
        note="Enter your password to return to the staff app."
        size="sm"
        busy={busy}
        footer={
          <DialogActions>
            <Button variant="ghost" onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" form={formId} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Lock strokeWidth={1.8} aria-hidden />}
              End presentation
            </Button>
          </DialogActions>
        }
      >
        <form id={formId} onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
          <Field label="Your password" error={error}>
            <PasswordInput ref={field} name="password" autoComplete="current-password" enterKeyHint="go" value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} />
          </Field>
          {/* Read out when a try fails: the message under the field is only read when the field is focused. */}
          <p role="status" className="sr-only">
            {error}
          </p>
        </form>
      </FloatingDialog>
    </>
  );
}

/**
 * Fail-closed expiry: when the signed 4 hours run out the screen goes to the page that signs the person out, instead of
 * quietly showing the staff app. A tablet that slept past the time does the same the moment it wakes (timers are throttled).
 */
export function PresentExpiryGuard({ expiresAt }: { expiresAt: number }) {
  useEffect(() => {
    const end = () => window.location.assign(PRESENT_EXPIRED_PATH);
    const wait = expiresAt * 1000 - Date.now();
    if (wait <= 0) {
      end();
      return;
    }
    const timer = window.setTimeout(end, Math.min(wait, 2 ** 31 - 1));
    const woke = () => {
      if (document.visibilityState === 'visible' && Date.now() >= expiresAt * 1000) end();
    };
    document.addEventListener('visibilitychange', woke);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', woke);
    };
  }, [expiresAt]);
  return null;
}
