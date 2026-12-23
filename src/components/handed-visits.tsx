'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { resumeHandedVisit } from '@/app/(internal)/customers/actions';
import { showFlash } from '@/components/flash';
import { Button } from '@/components/ui/button';
import type { HandedVisit } from '@/lib/customers';
import { OFFLINE_ERROR } from '@/lib/net-action';

const ago = (iso: string) => {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  return mins < 60 ? `${mins} min ago` : `${Math.floor(mins / 60)} h ${mins % 60} min ago`;
};

/** Home card for the receiver of a handover. */
export function HandedVisits({ visits }: { visits: HandedVisit[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!visits.length) return null;

  function resume(visitId: string) {
    setBusy(visitId);
    setError(null);
    start(async () => {
      const res = await resumeHandedVisit(visitId).catch(() => ({ ok: false as const, error: OFFLINE_ERROR }));
      if (!res.ok) return setError(res.error);
      showFlash(`Now attending ${visits.find((v) => v.visitId === visitId)?.customer ?? 'the customer'}`);
      router.push('/catalogue');
    });
  }

  return (
    <section aria-labelledby="handed-h" className="rounded-card border border-primary/35 bg-surface p-4">
      <h2 id="handed-h" className="text-sm font-semibold text-ink">
        Transferred to you
      </h2>
      <ul className="mt-1 divide-y divide-line">
        {visits.map((v) => (
          <li key={v.visitId} className="flex flex-wrap items-center justify-between gap-3 py-3 last:pb-0">
            <div className="min-w-0">
              <p className="truncate text-base font-semibold text-ink">{v.customer}</p>
              <p className="text-xs text-muted" suppressHydrationWarning>
                From {v.from}, {ago(v.at)}
              </p>
            </div>
            <Button onClick={() => resume(v.visitId)} disabled={pending}>
              {pending && busy === v.visitId ? <Loader2 className="animate-spin" /> : null} Continue
            </Button>
          </li>
        ))}
      </ul>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}
