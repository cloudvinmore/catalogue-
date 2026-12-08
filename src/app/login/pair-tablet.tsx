'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/form';
import { upperCaseInput } from '@/lib/utils';

/** "Set up as showroom tablet" (/login?pair=1): the owner reads a one-time code off their own screen; nobody signs in here. */
export function PairTablet() {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [paired, setPaired] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      try {
        const res = await fetch('/api/devices/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !body.ok) return setError(body.error ?? 'Could not set up this tablet. Try again.');
        setPaired(String(body.label));
      } catch {
        setError('No connection. Check the Wi-Fi and try again.');
      }
    });
  }

  if (paired) {
    return (
      <div className="flex flex-col gap-4" role="status">
        <p className="flex items-start gap-2.5 text-sm text-ink">
          <Check className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden />
          <span>
            This tablet is now the shared showroom tablet “{paired}”. Staff can sign in here with their own ID.
          </span>
        </p>
        <Link href="/login" className={buttonVariants({ size: 'lg' })}>
          Go to sign in
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div>
        <h1 className="font-display text-[26px] leading-tight font-medium">Set up as showroom tablet</h1>
        <p className="mt-1 text-sm text-muted">Ask the owner for a tablet code. It works once, for 10 minutes.</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="pairing_code">Tablet code</Label>
        <Input
          id="pairing_code"
          name="pairing_code"
          value={code}
          onChange={(e) => {
            setCode(upperCaseInput(e));
            setError(null);
          }}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={16}
          required
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'pairing-error' : undefined}
          className="h-12 text-base tracking-[0.2em] uppercase tabular-nums"
        />
        {error ? (
          <p id="pairing-error" role="alert" className="text-xs font-medium text-danger">
            {error}
          </p>
        ) : null}
      </div>
      <Button type="submit" size="lg" disabled={pending || !code.trim()}>
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Set up this tablet
      </Button>
      <Link href="/login" className={buttonVariants({ variant: 'ghost' })}>
        Back to sign in
      </Link>
    </form>
  );
}
