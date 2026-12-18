'use client';

import { ErrorPanel } from '@/components/error-panel';

/** A screen of the partner app failed. The way back is the partner Home, never the staff sign-in. */
export default function DealerError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorPanel error={error} reset={reset} homeHref="/dealer" />;
}
