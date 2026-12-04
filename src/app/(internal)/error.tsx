'use client';

import { ErrorPanel } from '@/components/error-panel';

/** Any screen inside the signed-in shell: the nav stays, only the content area shows the error and the way back. */
export default function InternalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorPanel error={error} reset={reset} />;
}
