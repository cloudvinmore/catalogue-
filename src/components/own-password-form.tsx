'use client';

import { startTransition, useActionState, useEffect, useId, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { FloatingDialog } from '@/components/floating-dialog';
import { showFlash } from '@/components/flash';
import { SuccessNotice } from '@/components/ui/notice';
import { Alert } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { newPasswordSchema, type OwnPasswordState } from '@/lib/validation/password';

/**
 * Change your own password (current password first). On the dealer account page it is a card with the three boxes open. With
 * `modal` (staff /account, inside the Security card) it is a quiet row with one "Change password" button that opens a compact
 * floating dialog over the page: Current password (focused), New password, Confirm new password, an inline error that keeps what
 * was typed, Cancel and Update password. Cancel, Escape, the backdrop and a saved password close it with the boxes emptied and
 * focus back on the button; a saved password also says "Password updated" on the row. One eye toggle shows both new fields.
 */
export function OwnPasswordForm({
  username,
  change,
  note,
  modal = false,
}: {
  username: string;
  change: (prev: OwnPasswordState, data: FormData) => Promise<OwnPasswordState>;
  note: string;
  modal?: boolean;
}) {
  const [state, action, pending] = useActionState<OwnPasswordState, FormData>(change, {});
  const [showNew, setShowNew] = useState(false);
  const [values, setValues] = useState({ current: '', password: '', confirm: '' });
  // The server's answer stays until the person types again.
  const [typedAfter, setTypedAfter] = useState<OwnPasswordState | null>(null);
  const answer = typedAfter === state ? {} : state;
  const form = useRef<HTMLFormElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const formId = useId();
  const [open, setOpen] = useState(false);
  // A saved password closes the dialog; its confirmation stays on the row until the dialog is opened again.
  const [updated, setUpdated] = useState(false);
  useEffect(() => {
    if (state.done) {
      setValues({ current: '', password: '', confirm: '' });
      if (modal) {
        setOpen(false);
        setShowNew(false);
        setUpdated(true);
        showFlash('Password updated');
        opener.current?.focus({ preventScroll: true });
      }
    } else if (state.field === 'current') form.current?.querySelector<HTMLInputElement>('input[name="current"]')?.focus();
  }, [state, modal]);

  const type = (key: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setTypedAfter(state);
    setValues((v) => ({ ...v, [key]: e.target.value }));
  };

  function openForm() {
    setUpdated(false);
    setTypedAfter(state); // an old refusal is not shown again
    setOpen(true);
  }

  function cancel() {
    setOpen(false);
    setShowNew(false);
    setValues({ current: '', password: '', confirm: '' });
    setTypedAfter(state);
    opener.current?.focus({ preventScroll: true });
  }

  // The same rule the server applies, shown under the box it concerns.
  const issues = newPasswordSchema.safeParse(values).error?.issues ?? [];
  const passwordIssue = values.password ? issues.find((i) => i.path[0] === 'password')?.message : undefined;
  const confirmIssue = values.confirm && values.confirm !== values.password ? 'The two passwords do not match.' : undefined;

  const formEl = (
    <form
      ref={form}
      id={modal ? formId : undefined}
      // Submitted by hand so a refused attempt keeps what was typed (a form `action` clears the boxes).
      onSubmit={(e) => {
        e.preventDefault();
        if (issues.length) return;
        const data = new FormData(e.currentTarget);
        setTypedAfter(state); // the last answer stays hidden while this attempt is saved
        startTransition(() => action(data));
      }}
      className={modal ? 'flex flex-col gap-4' : 'mt-5 flex flex-col gap-4'}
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
        modal ? (
          <Alert tone="error">{answer.error}</Alert>
        ) : (
          <p role="alert" className="text-sm text-danger">
            {answer.error}
          </p>
        )
      ) : null}
      {!modal && answer.done ? <SuccessNotice title="Password updated">Use the new password next time you sign in.</SuccessNotice> : null}
      <div className={modal ? 'flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end' : 'flex flex-wrap gap-2'}>
        {modal ? (
          <Button type="button" variant="ghost" onClick={cancel} disabled={pending}>
            Cancel
          </Button>
        ) : null}
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} {modal ? 'Update password' : 'Change password'}
        </Button>
      </div>
    </form>
  );

  if (!modal) {
    return (
      <section aria-labelledby="own-password-h" className="rounded-panel border border-line bg-surface p-5 sm:p-6">
        <h2 id="own-password-h" className="text-lg font-bold tracking-[-0.02em] text-ink">
          Password
        </h2>
        <p className="mt-1 text-sm text-pretty text-muted">{note}</p>
        {formEl}
      </section>
    );
  }

  return (
    <div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h3 id="own-password-h" className="font-semibold">
            Password
          </h3>
          <p className="mt-0.5 text-sm text-pretty text-muted">{note}</p>
        </div>
        <Button ref={opener} variant="outline" onClick={openForm} aria-haspopup="dialog" className="self-start sm:shrink-0">
          Change password
        </Button>
      </div>
      {updated && !open ? (
        <SuccessNotice title="Password updated" className="mt-3">
          Use the new password next time you sign in.
        </SuccessNotice>
      ) : null}
      <FloatingDialog open={open} onClose={cancel} busy={pending} title="Change password" note="Face ID and fingerprint keep working after a change." focusSelector='input[name="current"]'>
        {formEl}
      </FloatingDialog>
    </div>
  );
}
