'use client';

import { useActionState, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { PasswordStrengthMeter } from '@/components/ui/password-strength-meter';
import { focusFirstInvalid, issuesByField } from '@/lib/form-focus';
import { useBusyLabel } from '@/lib/use-slow-status';
import { newPasswordSchema } from '@/lib/validation/password';
import { changePassword, type ChangeState } from './actions';

export function ChangePasswordForm({ username }: { username: string }) {
  const [state, action, pending] = useActionState<ChangeState, FormData>(changePassword, {});
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  // Checked here first with the server's own schema, so a short or mismatched password is explained under its field.
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [typedAfter, setTypedAfter] = useState<ChangeState | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const label = useBusyLabel(pending, 'Saving password…', 'Save password');
  const serverError = state.error && typedAfter !== state ? state.error : null;

  return (
    <form
      ref={formRef}
      action={action}
      noValidate
      onSubmit={(e) => {
        const parsed = newPasswordSchema.safeParse({ password, confirm });
        if (parsed.success) return setFieldErrors({});
        e.preventDefault();
        setFieldErrors(issuesByField(parsed.error.issues));
        focusFirstInvalid(formRef.current);
      }}
      className="flex flex-col gap-4"
    >
      {/* Lets a password manager file the new password under the right account. */}
      <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
      <div className="flex flex-col">
        <Field label="New password" hint={password ? undefined : 'At least 10 characters, with a letter and a number'} error={fieldErrors.password || undefined}>
          <PasswordInput
            name="password"
            revealed={show}
            onRevealedChange={setShow}
            autoComplete="new-password"
            required
            minLength={10}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setFieldErrors((f) => ({ ...f, password: '' }));
              setTypedAfter(state);
            }}
            className="h-12 text-base"
          />
        </Field>
        <PasswordStrengthMeter value={password} minLength={10} hideWeakHint={Boolean(fieldErrors.password)} />
      </div>
      <Field label="Confirm new password" error={fieldErrors.confirm || serverError || undefined}>
        <PasswordInput
          name="confirm"
          revealed={show}
          onRevealedChange={setShow}
          autoComplete="new-password"
          required
          value={confirm}
          onChange={(e) => {
            setConfirm(e.target.value);
            setFieldErrors((f) => ({ ...f, confirm: '' }));
            setTypedAfter(state);
          }}
          className="h-12 text-base"
        />
      </Field>
      <Button type="submit" size="lg" disabled={pending}>
        {label}
      </Button>
    </form>
  );
}
