'use client';

import { startTransition, useActionState, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { SuccessNotice } from '@/components/ui/notice';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { newPasswordSchema, type OwnPasswordState } from '@/lib/validation/password';

/** Change your own password (current password first), on the staff and the dealer account pages. One eye toggle shows both new fields. */
export function OwnPasswordForm({ username, change, note }: { username: string; change: (prev: OwnPasswordState, data: FormData) => Promise<OwnPasswordState>; note: string }) {
  const [state, action, pending] = useActionState<OwnPasswordState, FormData>(change, {});
  const [showNew, setShowNew] = useState(false);
  const [values, setValues] = useState({ current: '', password: '', confirm: '' });
  // The server's answer stays until the person types again.
  const [typedAfter, setTypedAfter] = useState<OwnPasswordState | null>(null);
  const answer = typedAfter === state ? {} : state;
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.done) setValues({ current: '', password: '', confirm: '' });
    else if (state.field === 'current') form.current?.querySelector<HTMLInputElement>('input[name="current"]')?.focus();
  }, [state]);

  const type = (key: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setTypedAfter(state);
    setValues((v) => ({ ...v, [key]: e.target.value }));
  };

  // The same rule the server applies, shown under the box it concerns.
  const issues = newPasswordSchema.safeParse(values).error?.issues ?? [];
  const passwordIssue = values.password ? issues.find((i) => i.path[0] === 'password')?.message : undefined;
  const confirmIssue = values.confirm && values.confirm !== values.password ? 'The two passwords do not match.' : undefined;

  return (
    <section aria-labelledby="own-password-h" className="rounded-panel border border-line bg-surface p-5 sm:p-6">
      <h2 id="own-password-h" className="text-lg font-bold tracking-[-0.02em] text-ink">
        Password
      </h2>
      <p className="mt-1 text-sm text-pretty text-muted">{note}</p>
      <form
        ref={form}
        // Submitted by hand so a refused attempt keeps what was typed (a form `action` clears the boxes).
        onSubmit={(e) => {
          e.preventDefault();
          if (issues.length) return;
          const data = new FormData(e.currentTarget);
          setTypedAfter(null);
          startTransition(() => action(data));
        }}
        className="mt-5 flex flex-col gap-4"
      >
        <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
        <Field label="Current password" error={answer.field === 'current' ? answer.error : undefined}>
          <PasswordInput name="current" autoComplete="current-password" required value={values.current} onChange={type('current')} />
        </Field>
        <Field label="New password" hint="At least 10 characters, with a letter and a number" error={passwordIssue}>
          <PasswordInput name="password" autoComplete="new-password" required value={values.password} onChange={type('password')} revealed={showNew} onRevealedChange={setShowNew} />
        </Field>
        <Field label="Confirm new password" error={confirmIssue}>
          <PasswordInput name="confirm" autoComplete="new-password" required value={values.confirm} onChange={type('confirm')} revealed={showNew} onRevealedChange={setShowNew} />
        </Field>
        {answer.error && answer.field !== 'current' ? (
          <p role="alert" className="text-sm text-danger">
            {answer.error}
          </p>
        ) : null}
        {answer.done ? <SuccessNotice title="Password updated">Use the new password next time you sign in.</SuccessNotice> : null}
        <Button type="submit" disabled={pending} className="self-start">
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Change password
        </Button>
      </form>
    </section>
  );
}
