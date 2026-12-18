'use client';

import { ErrorPanel } from '@/components/error-panel';

/** A screen before sign-in failed (sign in, invite, activation). The way back is the partner door. */
export default function DealerDoorError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto min-h-dvh w-full px-4 py-10">
      <ErrorPanel error={error} reset={reset} homeHref="/dealer/login" />
    </main>
  );
}
