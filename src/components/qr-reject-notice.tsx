'use client';

import { ScanLine, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * Shown instead of the camera when a scanned code is not ours (UPI, website, Wi-Fi, another company's card).
 * The scanned text is never shown or copied anywhere; "Scan again" restarts the camera.
 */
export function QrRejectNotice({ title, children, onScanAgain }: { title: string; children: React.ReactNode; onScanAgain: () => void }) {
  return (
    <div role="alert" className="flex flex-col gap-3 rounded-card border border-danger/30 bg-danger/[0.08] p-4">
      <div className="flex items-start gap-3">
        <TriangleAlert className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden />
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-danger">{title}</p>
          <p className="mt-0.5 text-sm text-ink-2">{children}</p>
        </div>
      </div>
      <Button type="button" variant="outline" onClick={onScanAgain} className="self-start">
        <ScanLine /> Scan again
      </Button>
    </div>
  );
}
