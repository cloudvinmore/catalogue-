'use client';

import { ErrorPanel } from '@/components/error-panel';

/** A screen of the Team app failed. The way back is the Team Home. */
export default function OpsError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorPanel error={error} reset={reset} homeHref="/ops" />;
}
