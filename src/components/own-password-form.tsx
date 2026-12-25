'use client';

import { startTransition, useActionState, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { SuccessNotice } from '@/components/ui/notice';
import { Alert } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { PasswordStrengthMeter } from '@/components/ui/password-strength-meter';
import { DialogFooterActions, useOptionalSettingsDialog } from '@/components/ui/settings-dialog';
import { newPasswordSchema, type OwnPasswordState } from '@/lib/validation/password';

/**
 * Change your own password (current password first). Two shapes: the open card (no screen uses it today) and, with `inDialog`,
 * only the form, as the content of a `SettingsDialogRow` (staff `/account`, dealer `/dealer/account`): Current password (focused
 * by the row), New password, Confirm new password, an inline error that keeps what was typed, and the pinned footer's Cancel and
 * Update password (that submit button points at the form by id). A saved password closes the dialog with a "Password updated"
 * flash. One eye toggle shows both new fields.
 */
export function OwnPasswordForm({
  username,
  change,
  note,
  inDialog = false,
}: {
  username: string;
  change: (prev: OwnPasswordState, data: FormData) => Promise<OwnPasswordState>;
  note: string;
  inDialog?: boolean;
}) {
  const [state, action, pending] = useActionState<OwnPasswordState, FormData>(change, {});
  const [showNew, setShowNew] = useState(false);
  const [values, setValues] = useState({ current: '', password: '', confirm: '' });
  // The server's answer stays until the person types again.
  const [typedAfter, setTypedAfter] = useState<OwnPasswordState | null>(null);
  const answer = typedAfter === state ? {} : state;
  const form = useRef<HTMLFormElement>(null);
  const dialog = useOptionalSettingsDialog();
  const closeDialog = dialog?.close;
  const inside = inDialog && dialog !== null;
  useEffect(() => {
    if (state.done) {
      setValues({ current: '', password: '', confirm: '' });
      if (inside) {
        showFlash('Password updated');
        closeDialog?.();
      }
    } else if (state.field === 'current') form.current?.querySelector<HTMLInputElement>('input[name="current"]')?.focus();
  }, [state, inside, closeDialog]);

  const type = (key: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setTypedAfter(state);
    setValues((v) => ({ ...v, [key]: e.target.value }));
  };

  // The same rule the server applies, shown under the box it concerns.
  const issues = newPasswordSchema.safeParse(values).error?.issues ?? [];
  const passwordIssue = values.password ? issues.find((i) => i.path[0] === 'password')?.message : undefined;
  const confirmIssue = values.confirm && values.confirm !== values.password ? 'The passwords do not match.' : undefined;

  const formEl = (
    <form
      ref={form}
      id={inside ? dialog.formId : undefined}
      // Submitted by hand so a refused attempt keeps what was typed (a form `action` clears the boxes).
      onSubmit={(e) => {
        e.preventDefault();
        if (issues.length) return;
        const data = new FormData(e.currentTarget);
        setTypedAfter(state); // the last answer stays hidden while this attempt is saved
        startTransition(() => action(data));
      }}
      className={inside ? 'flex flex-col gap-4' : 'mt-5 flex flex-col gap-4'}
    >
      <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
      <Field label="Current password" error={answer.field === 'current' ? answer.error : undefined}>
        <PasswordInput name="current" autoComplete="current-password" required value={values.current} onChange={type('current')} />
      </Field>
      <div className="flex flex-col">
        <Field label="New password" hint={values.password ? undefined : 'At least 10 characters, with a letter and a number'} error={passwordIssue}>
          <PasswordInput name="password" autoComplete="new-password" required value={values.password} onChange={type('password')} revealed={showNew} onRevealedChange={setShowNew} />
        </Field>
        <PasswordStrengthMeter value={values.password} minLength={10} hideWeakHint={Boolean(passwordIssue)} />
      </div>
      <Field label="Confirm new password" error={confirmIssue}>
        <PasswordInput name="confirm" autoComplete="new-password" required value={values.confirm} onChange={type('confirm')} revealed={showNew} onRevealedChange={setShowNew} />
      </Field>
      {answer.error && answer.field !== 'current' ? (
        inside ? (
          <Alert tone="error">{answer.error}</Alert>
        ) : (
          <p role="alert" className="text-sm text-danger">
            {answer.error}
          </p>
        )
      ) : null}
      {!inside && answer.done ? <SuccessNotice title="Password updated">Use the new password next time you sign in.</SuccessNotice> : null}
      {!inside ? (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={pending}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Change password
          </Button>
        </div>
      ) : null}
    </form>
  );

  if (inside) {
    return (
      <>
        {formEl}
        <DialogFooterActions pending={pending} submitLabel="Update password" />
      </>
    );
  }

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
