'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { OnboardingStatus } from '@/components/dealer/onboarding-status';
import { SealCheck } from '@/components/dealer/seal-check';
import { Button, buttonVariants } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { Alert } from '@/components/ui/card';
import { registerFromInvite, type Registered } from '@/app/(dealer-public)/dealer/actions';
import { upperCaseInput } from '@/lib/utils';
import { captureClientDeviceHint } from '@/lib/device-info';
import type { InviteKind } from '@/lib/dealer/shared';

const TITLE: Record<InviteKind, string> = { OWNER: 'Register your firm', STAFF: 'Join your firm', REINSTALL: 'Link this phone' };

/**
 * Register this phone with an invite: firm and name (new dealers only), the mobile number the invite was made for, and the
 * verification code (the invite's token) the salesperson reads out. The code is never part of the link.
 *
 * Registering sets the phone's cookie, which re-renders the invite page with the invite now used. So that page always renders
 * this component, in the same place: `closed` is what to say about an invite that cannot be used, and `registered` is what the
 * server knows when this very phone redeemed it (a reload). Neither ever replaces the success screen.
 */
export function RegisterForm({
  code,
  kind: kindNow,
  firm: firmNow,
  name,
  closed = null,
  registered = null,
  onSignIn,
}: {
  code: string;
  kind: InviteKind;
  firm: string;
  name: string;
  closed?: React.ReactNode;
  registered?: Registered | null;
  /** Given when this form already sits on the sign-in door, where a link to the door would go nowhere. */
  onSignIn?: () => void;
}) {
  // As first shown: the re-render of a used invite carries no kind or firm.
  const [{ kind, firm }] = useState({ kind: kindNow, firm: firmNow });
  const [form, setForm] = useState({ firm, name, mobile: '', token: '' });
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Registered | null>(null);
  const [busy, start] = useTransition();
  const heading = useRef<HTMLHeadingElement>(null);
  const set = (key: keyof typeof form, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setError(null);
  };
  // The form is gone: move the reader to what replaced it.
  useEffect(() => {
    if (done) heading.current?.focus();
  }, [done]);

  const result = done ?? registered;
  if (result) {
    // Straight from the form, `approved` is the firm's standing; from the server on a reload, this login's own.
    const ready = done ? done.kind === 'REINSTALL' && done.approved : result.approved;
    const reinstall = result.kind === 'REINSTALL';
    return (
      <OnboardingStatus
        code={result.dealerCode}
        step={ready ? 3 : 2}
        seal={<SealCheck />}
        headingRef={heading}
        title={ready ? (reinstall ? 'Phone Linked' : 'You Are Approved') : 'Registration Received'}
        note={ready ? (reinstall ? 'Set a new password to finish.' : 'Accept the partner agreement and set your password to finish.') : 'Your request has been sent to the INDFURN office for verification.'}
      >
        {ready ? (
          <Link href={`/dealer/activate?id=${result.dealerCode}`} className={buttonVariants({ size: 'lg' })}>
            Continue
          </Link>
        ) : onSignIn ? (
          <button type="button" onClick={onSignIn} className="min-h-11 rounded-field text-sm font-semibold text-primary underline-offset-4 hover:underline">
            Already approved? Continue to sign in <span aria-hidden>→</span>
          </button>
        ) : (
          <Link href={`/dealer/login?id=${result.dealerCode}`} className="inline-flex min-h-11 items-center justify-center rounded-field text-sm font-semibold text-primary underline-offset-4 hover:underline">
            <span>
              Already approved? Continue to sign in <span aria-hidden>→</span>
            </span>
          </Link>
        )}
      </OnboardingStatus>
    );
  }

  if (closed && !busy) return closed;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const deviceHint = await captureClientDeviceHint();
          const res = await registerFromInvite({ code, ...form, ...(deviceHint ? { deviceHint } : {}) }).catch(() => ({ ok: false as const, error: 'No connection. Check the network and try again.' }));
          if (res.ok) setDone(res.data);
          else setError(res.error);
        });
      }}
    >
      <div className="mb-1 flex flex-col gap-1.5 text-center">
        <h1 className="font-display text-[32px] leading-tight font-medium text-balance">{TITLE[kind]}</h1>
        {firm ? (
          <p className="text-sm text-pretty text-muted">
            Prepared for <span className="font-semibold break-words text-ink">{firm}</span>
          </p>
        ) : null}
      </div>
      {kind === 'OWNER' ? (
        <Field label="Firm name">
          <Input name="organization" autoComplete="organization" required maxLength={120} value={form.firm} onChange={(e) => set('firm', e.target.value)} className="h-12 text-base" />
        </Field>
      ) : null}
      {kind !== 'REINSTALL' ? (
        <Field label="Your name">
          <Input name="name" autoComplete="name" required maxLength={80} value={form.name} onChange={(e) => set('name', e.target.value)} className="h-12 text-base" />
        </Field>
      ) : null}
      <Field label="Mobile number" hint="The number your invitation was sent to.">
        <Input name="tel" type="tel" inputMode="tel" autoComplete="tel" required maxLength={20} value={form.mobile} onChange={(e) => set('mobile', e.target.value)} className="h-12 text-base tabular-nums" />
      </Field>
      <Field label="Verification code" hint={kind === 'STAFF' ? '6 characters, from your firm’s owner.' : '6 characters, from your INDFURN salesperson.'}>
        <Input
          name="token"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          required
          maxLength={12}
          value={form.token}
          onChange={(e) => set('token', upperCaseInput(e))}
          className="h-14 text-center font-mono text-[22px] tracking-[0.35em] uppercase tabular-nums"
        />
      </Field>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" size="lg" disabled={busy}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} {kind === 'REINSTALL' ? 'Link This Phone' : 'Submit Registration'}
      </Button>
    </form>
  );
}
