'use client';

import { startTransition, useActionState, useEffect, useId, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Expand } from '@/components/motion/expand';
import { SuccessNotice } from '@/components/ui/notice';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { newPasswordSchema, type OwnPasswordState } from '@/lib/validation/password';

/**
 * Change your own password (current password first). On the dealer account page it is a card with the three boxes open. With
 * `collapsible` (staff /account, inside the Security card) it is a quiet row with one "Change password" button: the boxes open in
 * place, and Cancel or a saved password closes them again with the boxes emptied. One eye toggle shows both new fields.
 */
export function OwnPasswordForm({
  username,
  change,
  note,
  collapsible = false,
}: {
  username: string;
  change: (prev: OwnPasswordState, data: FormData) => Promise<OwnPasswordState>;
  note: string;
  collapsible?: boolean;
}) {
  const [state, action, pending] = useActionState<OwnPasswordState, FormData>(change, {});
  const [showNew, setShowNew] = useState(false);
  const [values, setValues] = useState({ current: '', password: '', confirm: '' });
  // The server's answer stays until the person types again.
  const [typedAfter, setTypedAfter] = useState<OwnPasswordState | null>(null);
  const answer = typedAfter === state ? {} : state;
  const form = useRef<HTMLFormElement>(null);
  const formId = useId();
  const [open, setOpen] = useState(!collapsible);
  // Set by "Change password": the boxes mount with the expanding row, so the first is focused once they exist.
  const wantFocus = useRef(false);
  useEffect(() => {
    if (!open || !wantFocus.current) return;
    wantFocus.current = false;
    form.current?.querySelector<HTMLInputElement>('input[name="current"]')?.focus({ preventScroll: true });
  }, [open]);
  // A saved password closes the row; its confirmation stays on the row until the form is opened again.
  const [updated, setUpdated] = useState(false);
  useEffect(() => {
    if (state.done) {
      setValues({ current: '', password: '', confirm: '' });
      if (collapsible) {
        setOpen(false);
        setShowNew(false);
        setUpdated(true);
      }
    } else if (state.field === 'current') form.current?.querySelector<HTMLInputElement>('input[name="current"]')?.focus();
  }, [state, collapsible]);

  const type = (key: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setTypedAfter(state);
    setValues((v) => ({ ...v, [key]: e.target.value }));
  };

  function openForm() {
    setUpdated(false);
    setTypedAfter(state); // an old refusal is not shown again
    setOpen(true);
    wantFocus.current = true;
  }

  function cancel() {
    setOpen(false);
    setShowNew(false);
    setValues({ current: '', password: '', confirm: '' });
    setTypedAfter(state);
  }

  // The same rule the server applies, shown under the box it concerns.
  const issues = newPasswordSchema.safeParse(values).error?.issues ?? [];
  const passwordIssue = values.password ? issues.find((i) => i.path[0] === 'password')?.message : undefined;
  const confirmIssue = values.confirm && values.confirm !== values.password ? 'The two passwords do not match.' : undefined;

  const formEl = (
    <form
      ref={form}
      id={collapsible ? formId : undefined}
      // Submitted by hand so a refused attempt keeps what was typed (a form `action` clears the boxes).
      onSubmit={(e) => {
        e.preventDefault();
        if (issues.length) return;
        const data = new FormData(e.currentTarget);
        setTypedAfter(null);
        startTransition(() => action(data));
      }}
      className={collapsible ? 'flex flex-col gap-4 pt-4' : 'mt-5 flex flex-col gap-4'}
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
      {!collapsible && answer.done ? <SuccessNotice title="Password updated">Use the new password next time you sign in.</SuccessNotice> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} {collapsible ? 'Save password' : 'Change password'}
        </Button>
        {collapsible ? (
          <Button type="button" variant="ghost" onClick={cancel} disabled={pending}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );

  if (!collapsible) {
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
        {open ? null : (
          <Button variant="outline" onClick={openForm} aria-expanded={false} aria-controls={formId} className="self-start sm:shrink-0">
            Change password
          </Button>
        )}
      </div>
      {updated && !open ? (
        <SuccessNotice title="Password updated" className="mt-3">
          Use the new password next time you sign in.
        </SuccessNotice>
      ) : null}
      <Expand open={open}>{formEl}</Expand>
    </div>
  );
}
