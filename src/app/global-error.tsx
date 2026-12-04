'use client';

import { ErrorPanel } from '@/components/error-panel';
import './globals.css';

/** Last resort when the root layout itself fails. It replaces <html> and renders on the light Alabaster palette (the app has no dark mode). */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en-IN" suppressHydrationWarning>
      <body className="min-h-dvh bg-paper px-4 py-10 antialiased">
        <title>Something did not load · INDFURN</title>
        <ErrorPanel error={error} reset={reset} />
      </body>
    </html>
  );
}
