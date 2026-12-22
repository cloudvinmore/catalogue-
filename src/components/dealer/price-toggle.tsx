'use client';

import { useId, useRef, useState, useTransition } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { hideDealerPrices, revealDealerPrices } from '@/app/(dealer-app)/dealer/actions';

/**
 * Hide / show prices, for a dealer turning the phone to a customer. Hiding is one tap. Showing asks for the account password,
 * so whoever is holding the phone cannot bring the prices back. While hidden the server selects no price column at all.
 * Render only when this login has a price at all.
 */
export function PriceToggle({ hidden }: { hidden: boolean }) {
  const [hiding, startHiding] = useTransition();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const formId = useId();
  const Icon = hiding ? Loader2 : hidden ? Eye : EyeOff;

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
      const res = await revealDealerPrices(password);
      if (res.ok) {
        close();
        setBusy(false);
        return;
      }
      if (res.redirectTo) {
        window.location.assign(res.redirectTo); // a full load: nothing of the old session stays on screen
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
      <Button
        variant="outline"
        size="sm"
        className="hit-44 shrink-0"
        disabled={hiding}
        aria-haspopup={hidden ? 'dialog' : undefined}
        onClick={() => (hidden ? setOpen(true) : startHiding(() => hideDealerPrices()))}
      >
        <Icon className={hiding ? 'animate-spin' : undefined} aria-hidden />
        {hidden ? 'Show prices' : 'Hide prices'}
      </Button>
      <FloatingDialog
        open={open}
        onClose={close}
        title="Show prices"
        note="Enter your password to show prices on this phone."
        size="sm"
        busy={busy}
        footer={
          <DialogActions>
            <Button variant="ghost" onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" form={formId} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Eye aria-hidden />}
              Show prices
            </Button>
          </DialogActions>
        }
      >
        <form id={formId} onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
          <Field label="Your password" error={error}>
            {/* autoComplete off: a saved password filled in for them would let anyone holding the phone through. */}
            <PasswordInput ref={field} name="reveal-password" autoComplete="off" data-1p-ignore data-lpignore="true" enterKeyHint="go" value={password} onChange={(e) => setPassword(e.target.value)} readOnly={busy} />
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
