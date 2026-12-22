'use client';

import Link from 'next/link';
import { useEffect, useState, useTransition } from 'react';
import { Loader2 } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/form';
import { upperCaseInput } from '@/lib/utils';
import { captureClientDeviceHint } from '@/lib/device-info';

/** How long the confirmation stays up. Shorter with reduced motion: there is no animation to watch first. */
const REDIRECT_MS = 1800;
const REDIRECT_REDUCED_MS = 900;

/** The confirmation after a good code (`.pair-*` in globals.css). It takes the tablet to sign in by itself. */
function PairedConfirmation({ label }: { label: string }) {
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // A full load, so the server renders /login with the device cookie pairing just set. `replace`: Back must not return here.
    const timer = window.setTimeout(() => window.location.replace('/login'), reduced ? REDIRECT_REDUCED_MS : REDIRECT_MS);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div role="status" className="flex flex-col items-center py-3 text-center">
      <span className="relative block size-16" aria-hidden>
        <span className="pair-halo absolute inset-0 rounded-full bg-ok/10" />
        {/* Paths, not a <circle>: Safari is unreliable with pathLength on circles, and these are iPads. */}
        <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" className="relative size-16 text-ok">
          <path className="pair-ring" d="M32 6a26 26 0 1 1 0 52a26 26 0 1 1 0-52" pathLength="1" strokeWidth="2" />
          <path className="pair-tick" d="M21.5 32.5 29 40 43 25" pathLength="1" strokeWidth="3" />
        </svg>
      </span>
      <h1 className="mt-5 font-display text-[26px] leading-tight font-medium text-balance">Showroom tablet ready</h1>
      <p className="mt-2 text-sm text-pretty text-ink-2 [overflow-wrap:anywhere]">
        This tablet is now “{label}”. Staff can sign in here with their own ID.
      </p>
      <p className="mt-5 text-xs text-muted">Opening sign-in…</p>
    </div>
  );
}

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
        const deviceHint = await captureClientDeviceHint();
        const res = await fetch('/api/devices/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, ...(deviceHint ? { deviceHint } : {}) }) });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !body.ok) return setError(body.error ?? 'Unable to set up this tablet. Please try again.');
        setPaired(String(body.label));
      } catch {
        setError('No internet connection. Check your network and try again.');
      }
    });
  }

  if (paired) return <PairedConfirmation label={paired} />;

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div>
        <h1 className="font-display text-[26px] leading-tight font-medium">Set up as showroom tablet</h1>
        <p className="mt-1 text-sm text-muted">Enter the tablet code issued by the owner. It is valid once, for 10 minutes.</p>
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
