'use client';

import { useState, useTransition } from 'react';
import { PhotoPicker, type PickedPhoto } from '@/components/complaints/photo-picker';
import { SealCheck } from '@/components/dealer/seal-check';
import { Button } from '@/components/ui/button';
import { SuccessNotice } from '@/components/ui/notice';
import { ticketLabel } from '@/lib/complaints/shared';
import { removeComplaintFiles, uploadComplaintFile } from '@/lib/complaints/upload';
import { runSafeAction } from '@/lib/net-action';
import { confirmPickup } from '../actions';

/** `open` is false once the code is used or inactive; whoever just confirmed here still sees their own confirmation. */
export function ConfirmPickup({ token, open, closedNote }: { token: string; open: boolean; closedNote: string }) {
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (done) {
    return (
      <div className="flex flex-col items-center gap-4">
        <SealCheck />
        <SuccessNotice title={`Pickup confirmed: ${ticketLabel(done)}`}>The goods are marked as collected.</SuccessNotice>
      </div>
    );
  }
  if (!open && !pending) {
    return (
      <p role="status" className="rounded-card bg-tint p-3 text-sm">
        {closedNote}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="mb-2 text-sm font-semibold">Photo at collection (optional)</p>
        <PhotoPicker value={photos} onChange={setPhotos} disabled={pending} max={1} label="Take a photo" />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div>
        <Button
          size="lg"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null);
              let path: string | null = null;
              if (photos[0]) {
                const { blob } = photos[0];
                const up = await runSafeAction(() => uploadComplaintFile('pickups', blob, 'webp', 'image/webp'));
                if (!up.ok) return setError(up.error);
                path = up.path;
              }
              const r = await runSafeAction(() => confirmPickup({ token, photoPath: path }));
              if (!r.ok) {
                if (path) void runSafeAction(() => removeComplaintFiles([path!]));
                return setError(r.error);
              }
              navigator.vibrate?.(30);
              setDone(r.data.tokenNo);
            })
          }
        >
          {pending ? 'Confirming…' : 'Confirm pickup'}
        </Button>
      </div>
    </div>
  );
}
