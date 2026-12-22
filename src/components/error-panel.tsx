'use client';

import { useEffect, useState } from 'react';
import { RotateCcw, WifiOff, ServerCrash } from 'lucide-react';

type Cause = 'offline' | 'server' | 'client';

/**
 * Where "Back to Home" leads when the boundary did not say: the home of the app the person is in, so a dealer is never sent
 * to the staff sign-in. A sign-in door is its own home.
 */
function homeFor(path: string): string {
  if (/^\/dealer\/(join|activate|legal)(\/|$)/.test(path)) return '/dealer/login';
  if (/^\/dealer\/login\/?$/.test(path)) return '/dealer/login';
  if (/^\/dealer(\/|$)/.test(path)) return '/dealer';
  if (/^\/ops(\/|$)/.test(path)) return '/ops';
  if (/\/login\/?$/.test(path)) return path;
  return '/';
}

/**
 * What a route error boundary shows. It names the likely cause in plain words (no connection / the server did not answer /
 * this screen failed to draw) and never the error text itself: messages can carry SQL, stack frames or record ids, so they
 * are only logged to this device's console. "Back to Home" goes to `homeHref`, or to the home of the app being used.
 */
export function ErrorPanel({ error, reset, homeHref }: { error: Error & { digest?: string }; reset: () => void; homeHref?: string }) {
  const [cause, setCause] = useState<Cause>('server');
  const [detected, setDetected] = useState('/');
  useEffect(() => setDetected(homeFor(window.location.pathname)), []);
  useEffect(() => {
    console.error(error);
    setCause(!navigator.onLine ? 'offline' : error.digest ? 'server' : 'client');
    const up = () => setCause((c) => (c === 'offline' ? 'server' : c));
    window.addEventListener('online', up);
    return () => window.removeEventListener('online', up);
  }, [error]);

  const copy: Record<Cause, { title: string; body: string }> = {
    offline: {
      title: 'This screen needs a connection',
      body: 'The tablet lost Wi-Fi while loading. Nothing you saved earlier is lost. Reconnect, then tap Try again.',
    },
    server: {
      title: 'The server did not answer in time',
      body: 'The showroom network or our server is slow right now. Your saved drafts and quotations are safe. Tap Try again in a moment.',
    },
    client: {
      title: 'This screen could not be shown',
      body: 'Something on this page failed to load. Try again; if it keeps happening, go back to Home and open it from there.',
    },
  };
  const { title, body } = copy[cause];
  const Icon = cause === 'offline' ? WifiOff : ServerCrash;

  return (
    <div role="alert" className="mx-auto flex min-h-[55dvh] max-w-md flex-col items-center justify-center gap-4 px-2 text-center">
      <span aria-hidden className="flex size-14 items-center justify-center rounded-full bg-tint text-muted">
        <Icon className="size-6" strokeWidth={1.6} />
      </span>
      <div className="flex flex-col gap-2">
        <h1 className="font-display text-2xl font-bold tracking-[-0.03em] text-balance text-ink">{title}</h1>
        <p className="text-sm text-pretty text-muted">{body}</p>
        {error.digest ? <p className="text-xs text-muted tabular-nums">Reference: {error.digest}</p> : null}
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <button
          type="button"
          onClick={reset}
          className="press inline-flex h-11 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-on-primary transition-colors hover:bg-primary-hover"
        >
          <RotateCcw className="size-4" aria-hidden /> Try again
        </button>
        {/* A plain link (full load) so a broken client state cannot keep the Home page from opening. */}
        <a href={homeHref ?? detected} className="press inline-flex h-11 items-center rounded-full border border-line bg-surface px-5 text-sm font-semibold text-ink transition-colors hover:bg-tint">
          Back to Home
        </a>
      </div>
    </div>
  );
}
