'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { Check, CircleCheck, Copy, KeyRound, Loader2, RefreshCw, X } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { generateTemporaryPassword, parseResetPassword, resetPasswordChecks } from '@/lib/auth/password-reset';
import { runSafeAction } from '@/lib/net-action';
import { cn, type ActionResult } from '@/lib/utils';

type Props = {
  /** Calls the server action with the sanitized (outer-trimmed) password. */
  onReset: (newPassword: string) => Promise<ActionResult>;
  /** True when the owner is resetting their own password rather than a staff member's temporary one. */
  isSelf?: boolean;
  /** Disables the controls while another mutation on the same row is running. */
  disabled?: boolean;
  /** Optional callback invoked after a successful reset. */
  onSuccess?: () => void;
};

async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy selection copy for restricted mobile WebViews.
    }
  }
  if (typeof document === 'undefined') return false;
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    document.body.removeChild(area);
  }
  return ok;
}

/**
 * Focused inline password reset control shared by `/team` and `/admin/employees`.
 * Submits via a real `<form>` (phone Done/Enter works), shows validation and Auth errors directly under
 * the input, offers 1-tap readable temporary password generation, and keeps the newly set password visible
 * in an inline confirmation card with 1-tap Copy until dismissed or the row closes.
 */
export function ResetPasswordBox({ onReset, isSelf = false, disabled = false, onSuccess }: Props) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pending, start] = useTransition();
  const [value, setValue] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedPassword, setSavedPassword] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyNote, setCopyNote] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const busy = pending || disabled;
  const checks = resetPasswordChecks(value);

  function handleGenerate() {
    let next = generateTemporaryPassword();
    if (next === value || next === savedPassword) {
      next = generateTemporaryPassword();
    }
    setValue(next);
    setRevealed(true);
    setError(null);
    inputRef.current?.focus({ preventScroll: true });
  }

  function handleSubmit(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (busy) return;
    const parsed = parseResetPassword(value);
    if (!parsed.ok) {
      setError(parsed.error);
      inputRef.current?.focus({ preventScroll: true });
      return;
    }

    setError(null);
    start(async () => {
      const res = await runSafeAction(() => onReset(parsed.password));
      if (!res.ok) {
        setError(res.error || 'Could not update the password right now. Please try again.');
        inputRef.current?.focus({ preventScroll: true });
        return;
      }
      setValue('');
      setRevealed(false);
      setSavedPassword(parsed.password);
      setCopied(false);
      setCopyNote(null);
      showFlash(isSelf ? 'Password updated.' : 'Password reset. Share it in person.');
      onSuccess?.();
    });
  }

  async function handleCopy() {
    if (!savedPassword) return;
    const ok = await copyText(savedPassword);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    if (ok) {
      setCopied(true);
      setCopyNote(null);
      copyTimer.current = setTimeout(() => setCopied(false), 2500);
    } else {
      setCopied(false);
      setCopyNote('Select and copy the password above.');
    }
  }

  const hint =
    value.length > 0 ? (
      <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className={cn('inline-flex items-center gap-1', checks.minLength && 'font-medium text-ok')}>
          {checks.minLength ? <Check className="size-3.5 shrink-0" aria-hidden /> : null}
          8+ characters
        </span>
        <span className={cn('inline-flex items-center gap-1', checks.hasLetter && 'font-medium text-ok')}>
          {checks.hasLetter ? <Check className="size-3.5 shrink-0" aria-hidden /> : null}
          Letter
        </span>
        <span className={cn('inline-flex items-center gap-1', checks.hasNumber && 'font-medium text-ok')}>
          {checks.hasNumber ? <Check className="size-3.5 shrink-0" aria-hidden /> : null}
          Number
        </span>
        {checks.outerSpace ? <span className="text-muted">Outer spaces trimmed</span> : null}
      </span>
    ) : (
      'At least 8 characters with a letter and a number.'
    );

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3">
      <Field label="New password" htmlFor={inputId} error={error ?? undefined} hint={hint}>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <PasswordInput
              ref={inputRef}
              id={inputId}
              name="new_password"
              autoComplete="new-password"
              enterKeyHint="done"
              value={value}
              revealed={revealed}
              onRevealedChange={setRevealed}
              disabled={busy}
              aria-invalid={Boolean(error) || undefined}
              aria-describedby={error ? `${inputId}-error` : `${inputId}-hint`}
              onChange={(ev) => {
                setValue(ev.target.value);
                if (error) setError(null);
              }}
            />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={handleGenerate} className="flex-1 px-4 sm:flex-none">
              <RefreshCw aria-hidden /> Generate
            </Button>
            <Button type="submit" variant="default" disabled={busy || value.length === 0} className="flex-1 px-4 sm:flex-none">
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : <KeyRound aria-hidden />}
              {pending ? 'Resetting…' : 'Reset'}
            </Button>
          </div>
        </div>
      </Field>

      {savedPassword ? (
        <div role="status" aria-live="polite" className="fade-in rounded-card border border-ok/25 bg-ok/[0.06] p-3.5">
          <div className="flex items-start justify-between gap-2">
            <p className="flex items-center gap-2 text-sm font-semibold text-ok">
              <CircleCheck className="size-4 shrink-0" aria-hidden />
              <span>{isSelf ? 'Password updated' : 'Password reset'}</span>
            </p>
            <button
              type="button"
              onClick={() => {
                setSavedPassword(null);
                setCopied(false);
                setCopyNote(null);
              }}
              aria-label="Dismiss password confirmation"
              className="hit-44 -mt-1 -mr-1 flex size-8 shrink-0 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-ok/10 hover:text-ink"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-field border border-ok/20 bg-surface px-3 py-2">
            <code translate="no" className="min-w-0 flex-1 break-all font-mono text-[15px] font-semibold tracking-wide text-ink select-all">
              {savedPassword}
            </code>
            <Button type="button" variant="outline" size="sm" onClick={() => void handleCopy()} className="hit-44 shrink-0">
              {copied ? <Check className="text-ok" aria-hidden /> : <Copy aria-hidden />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>

          {copyNote ? <p className="mt-1.5 text-xs text-muted">{copyNote}</p> : null}
          <p className="mt-2 text-[13px] text-ink-2">
            {isSelf ? 'Use this password next time you sign in.' : 'They will set their own password on next sign-in.'}
          </p>
        </div>
      ) : null}
    </form>
  );
}
