'use client';

import { startTransition, useActionState, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { Alert } from '@/components/ui/card';
import { DEALER_TERMS_ACCEPT } from '@/lib/dealer/shared';
import { activateDealer, type ActivateState } from '../actions';

export function ActivateForm({ code }: { code: string }) {
  const [state, action, busy] = useActionState<ActivateState, FormData>(activateDealer, {});
  const [revealed, setRevealed] = useState(false);
  const [accepted, setAccepted] = useState(false);

  return (
    // Submitted by hand so a refused password does not clear the fields and the tick.
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}
    >
      <input type="hidden" name="code" value={code} />
      {/* Password managers file the new password under this name. */}
      <input type="text" name="username" autoComplete="username" value={code} readOnly hidden />
      <Checkbox name="accept" label={DEALER_TERMS_ACCEPT} checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="min-h-11 items-start gap-3 text-pretty [&_input]:mt-0.5 [&_input]:shrink-0" />
      {state.field === 'accept' ? (
        <p role="alert" className="text-xs font-medium text-danger">
          {state.error}
        </p>
      ) : null}
      <Field label="New password" hint="At least 10 characters, with a letter and a number." error={state.field === 'password' ? state.error : undefined}>
        <PasswordInput name="password" autoComplete="new-password" required revealed={revealed} onRevealedChange={setRevealed} className="h-12 text-base" />
      </Field>
      <Field label="Type it again" error={state.field === 'confirm' ? state.error : undefined}>
        <PasswordInput name="confirm" autoComplete="new-password" required revealed={revealed} onRevealedChange={setRevealed} className="h-12 text-base" />
      </Field>
      {state.error && !state.field ? <Alert tone="error">{state.error}</Alert> : null}
      <Button type="submit" size="lg" disabled={busy || !accepted}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Activate and sign in
      </Button>
    </form>
  );
}
