'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Camera, Loader2, RefreshCw } from 'lucide-react';
import { ConfirmButton } from '@/components/confirm-button';
import { PortraitCropper, usePortraitCrop } from '@/components/staff/portrait-cropper';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { uploadStaffPhoto } from '@/lib/images/staff-photo';
import type { EmployeeRow } from '@/lib/types';
import type { ActionResult } from '@/lib/utils';

type Change = { avatar_path?: string | null; show_phone_on_card?: boolean; show_emergency_on_card?: boolean };

function emergencyStatusCopy(person: Pick<EmployeeRow, 'blood_group' | 'emergency_phone'>): string {
  const bg = person.blood_group?.trim();
  const em = person.emergency_phone?.trim();
  if (bg && em) return `Shows ${bg} & emergency contact (${em}) on the back of the ID card.`;
  if (bg) return `Shows ${bg} on the back of the ID card.`;
  if (em) return `Shows emergency contact (${em}) on the back of the ID card.`;
  return 'Add a blood group or emergency phone to this person first.';
}

/**
 * Photo, phone/emergency choices and card link for one person's public ID card. `save` and `renew` are the console's own server actions.
 * `photo` is true only on the owner's Staff console: everywhere else ID photos belong to Graphics & Digital Marketing.
 */
export function CardSettings({ person, save, renew, photo = false }: { person: EmployeeRow; save: (change: Change) => Promise<ActionResult>; renew: () => Promise<ActionResult>; photo?: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const run = (fn: () => Promise<ActionResult>) =>
    start(async () => {
      setError(null);
      try {
        const res = await fn();
        if (!res.ok) setError(res.error);
      } catch {
        setError('That did not save. Check the connection and try again.');
      }
      router.refresh();
    });

  const upload = (file: File) =>
    run(async () => {
      const path = await uploadStaffPhoto(person.id, file);
      if (!path) return { ok: false, error: 'The photo did not upload. Try a different picture.' };
      return save({ avatar_path: path });
    });
  // Nothing uploads or saves until the owner taps "Use this photo"; Cancel leaves the stored photo as it was.
  const crop = usePortraitCrop(upload);

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium">Public ID card</p>
      {!photo ? (
        <p className="text-xs text-pretty text-muted">
          {person.avatar_path ? '' : 'No ID photo yet: it is waiting in the Graphics queue. '}ID photos are managed by the Graphics & Digital Marketing team.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={input}
            type="file"
            accept="image/*"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) crop.pick(file);
            }}
          />
          <Button variant="outline" disabled={pending} onClick={() => input.current?.click()}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Camera aria-hidden />} {person.avatar_path ? 'Replace photo' : 'Add photo'}
          </Button>
          {person.avatar_path ? (
            <ConfirmButton variant="ghost" disabled={pending} confirmLabel="Confirm removal" onConfirm={() => run(() => save({ avatar_path: null }))}>
              Remove photo
            </ConfirmButton>
          ) : null}
        </div>
      )}
      <div className="flex min-h-11 items-center justify-between gap-3 text-sm">
        <span>
          Show work phone on public ID card
          <span className="block text-xs text-muted">{person.phone ? `${person.phone} is visible to anyone who scans the card.` : 'No mobile number saved yet.'}</span>
        </span>
        <Switch
          checked={person.show_phone_on_card}
          disabled={pending || (!person.show_phone_on_card && !person.phone)}
          aria-label={`Show work phone on ${person.full_name}’s public ID card`}
          onCheckedChange={(on) => run(() => save({ show_phone_on_card: on }))}
        />
      </div>
      <div className="flex min-h-11 items-center justify-between gap-3 text-sm">
        <span>
          Show emergency info on card back
          <span className="block text-xs text-muted">{emergencyStatusCopy(person)}</span>
        </span>
        <Switch
          checked={person.show_emergency_on_card ?? false}
          disabled={pending || (!person.show_emergency_on_card && !(person.blood_group?.trim() || person.emergency_phone?.trim()))}
          aria-label={`Show emergency info on ${person.full_name}’s card back`}
          onCheckedChange={(on) => run(() => save({ show_emergency_on_card: on }))}
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <ConfirmButton variant="outline" disabled={pending} confirmLabel="Confirm replacement" onConfirm={() => run(renew)}>
          <RefreshCw aria-hidden /> Regenerate QR
        </ConfirmButton>
        <span className="text-xs text-muted">The printed card’s QR stops working. Print a new card.</span>
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {photo ? <PortraitCropper {...crop.cropperProps} /> : null}
    </div>
  );
}
