'use client';

import { useEffect } from 'react';
import { ErrorPanel } from '@/components/error-panel';
import './globals.css';

/**
 * Last resort when the root layout itself fails. It replaces <html>, so it re-applies the saved light / dark choice itself
 * (no inline script: the CSP nonce is not available here).
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    try {
      const t = localStorage.getItem('indfurn-theme') || 'system';
      const dark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.classList.toggle('dark', dark);
    } catch {
      /* storage blocked */
    }
  }, []);
  return (
    <html lang="en-IN" suppressHydrationWarning>
      <body className="min-h-dvh bg-paper px-4 py-10 antialiased">
        <title>Something did not load · INDFURN</title>
        <ErrorPanel error={error} reset={reset} />
      </body>
    </html>
  );
}
