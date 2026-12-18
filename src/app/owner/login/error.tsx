'use client';

import { ErrorPanel } from '@/components/error-panel';

/** This door is its own way back. */
export default function OwnerDoorError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto min-h-dvh w-full px-4 py-10">
      <ErrorPanel error={error} reset={reset} homeHref="/owner/login" />
    </main>
  );
}
