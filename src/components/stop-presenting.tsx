'use client';

import { useState } from 'react';
import { Loader2, MonitorX } from 'lucide-react';
import { setPresentMode } from '@/app/(internal)/actions';
import { showFlash } from '@/components/flash';

/** The one control of a presented screen besides browsing. A full reload brings the shell and the staff view back. */
export function StopPresenting() {
  const [busy, setBusy] = useState(false);

  async function stop() {
    setBusy(true);
    try {
      const res = await setPresentMode(false);
      if (!res.ok) throw new Error(res.error);
      window.location.reload();
    } catch {
      setBusy(false);
      showFlash('Could not stop presenting. Check the connection and try again.');
    }
  }

  return (
    <button type="button" onClick={() => void stop()} disabled={busy} className="press inline-flex h-11 shrink-0 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold whitespace-nowrap text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-60">
      {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <MonitorX className="size-4" aria-hidden />}
      Stop presenting
    </button>
  );
}
