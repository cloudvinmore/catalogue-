'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { Alert } from '@/components/ui/card';
import { registerFromInvite, type Registered } from '@/app/(dealer-public)/dealer/actions';
import { upperCaseInput } from '@/lib/utils';
import type { InviteKind } from '@/lib/dealer/shared';

/**
 * Register this phone with an invite: firm and name (new dealers only), the mobile number the invite was made for, and the
 * registration token the salesperson reads out. The token is never part of the link.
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
}: {
  code: string;
  kind: InviteKind;
  firm: string;
  name: string;
  closed?: React.ReactNode;
  registered?: Registered | null;
}) {
  // As first shown: the re-render of a used invite carries no kind or firm.
  const [{ kind, firm }] = useState({ kind: kindNow, firm: firmNow });
  const [form, setForm] = useState({ firm, name, mobile: '', token: '' });
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Registered | null>(null);
  const [busy, start] = useTransition();
  const set = (key: keyof typeof form, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setError(null);
  };

  const result = done ?? registered;
  if (result) {
    // Straight from the form, `approved` is the firm's standing; from the server on a reload, this login's own.
    const ready = done ? done.kind === 'REINSTALL' && done.approved : result.approved;
    return (
      <div role="status" className="tick-in flex flex-col gap-4 text-center">
        <h2 className="font-display text-[28px] leading-tight font-medium text-balance">{ready ? 'Phone registered' : 'Registration received'}</h2>
        <p className="text-sm text-pretty text-ink-2">
          {ready
            ? result.kind === 'REINSTALL'
              ? 'Choose a new password to finish.'
              : 'You are approved. Choose your password to finish.'
            : result.kind === 'STAFF'
              ? 'Our INDFURN manager will verify and activate your login.'
              : 'Access will be activated after INDFURN office approval.'}
        </p>
        <div>
          <p className="micro text-muted">Your Dealer ID</p>
          <p className="mt-1 text-2xl font-semibold tracking-wide tabular-nums" translate="no">
            {result.dealerCode}
          </p>
        </div>
        {ready ? (
          <Link href={`/dealer/activate?id=${result.dealerCode}`} className={buttonVariants({ size: 'lg' })}>
            Set password
          </Link>
        ) : (
          <>
            <p className="text-xs text-pretty text-muted">Note it down. After approval, open this app on this phone and enter your Dealer ID.</p>
            <Link href="/dealer/login" className={buttonVariants({ size: 'lg', variant: 'outline' })}>
              Go to dealer sign in
            </Link>
          </>
        )}
      </div>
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
          const res = await registerFromInvite({ code, ...form }).catch(() => ({ ok: false as const, error: 'No connection. Check the network and try again.' }));
          if (res.ok) setDone(res.data);
          else setError(res.error);
        });
      }}
    >
      <h2 className="font-display text-[28px] leading-tight font-medium text-balance">{kind === 'OWNER' ? 'Register your firm' : kind === 'STAFF' ? 'Join your firm' : 'Register this phone'}</h2>
      {kind === 'OWNER' ? (
        <Field label="Firm name">
          <Input name="organization" autoComplete="organization" required maxLength={120} value={form.firm} onChange={(e) => set('firm', e.target.value)} />
        </Field>
      ) : (
        <p className="text-sm text-muted">{firm}</p>
      )}
      {kind !== 'REINSTALL' ? (
        <Field label="Your name">
          <Input name="name" autoComplete="name" required maxLength={80} value={form.name} onChange={(e) => set('name', e.target.value)} />
        </Field>
      ) : null}
      <Field label="Mobile number" hint="The number the invite was sent to.">
        <Input name="tel" type="tel" inputMode="tel" autoComplete="tel" required maxLength={20} value={form.mobile} onChange={(e) => set('mobile', e.target.value)} />
      </Field>
      <Field label="Registration token" hint={kind === 'STAFF' ? 'Six letters and numbers from your firm’s owner.' : 'Six letters and numbers from your salesperson.'}>
        <Input
          name="token"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          required
          maxLength={12}
          value={form.token}
          onChange={(e) => set('token', upperCaseInput(e))}
          className="text-base tracking-[0.2em] uppercase tabular-nums"
        />
      </Field>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" size="lg" disabled={busy}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Register this phone
      </Button>
    </form>
  );
}
