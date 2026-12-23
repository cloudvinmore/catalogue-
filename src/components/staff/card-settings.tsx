'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Camera, Loader2, RefreshCw, ShieldAlert } from 'lucide-react';
import { ConfirmButton } from '@/components/confirm-button';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { PortraitCropper, usePortraitCrop } from '@/components/staff/portrait-cropper';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import { uploadStaffPhoto } from '@/lib/images/staff-photo';
import { CARD_REPLACE_REASONS, CARD_REPLACE_REASON_LABEL, type CardReplaceReason } from '@/lib/staff-cards-shared';
import type { EmployeeRow } from '@/lib/types';
import type { ActionResult } from '@/lib/utils';

type Change = { avatar_path?: string | null; show_phone_on_card?: boolean; show_emergency_on_card?: boolean };
type RenewOpts = { reason: CardReplaceReason; note?: string };

function emergencyStatusCopy(person: Pick<EmployeeRow, 'blood_group' | 'emergency_phone'>): string {
  const bg = person.blood_group?.trim();
  const em = person.emergency_phone?.trim();
  if (bg && em) return `Shows ${bg} & emergency contact (${em}) on the back of the ID card.`;
  if (bg) return `Shows ${bg} on the back of the ID card.`;
  if (em) return `Shows emergency contact (${em}) on the back of the ID card.`;
  return 'Add a blood group or emergency phone to this person first.';
}

/**
 * Photo, phone/emergency choices and (Owner-only) card replacement for one person's public ID card.
 * `renew` is omitted on `/team` so managers can never accidentally break a 5-year printed PVC card.
 * On `/admin/employees`, replacing a QR requires an explicit lost/stolen modal with reason + typing the Staff ID.
 */
export function CardSettings({
  person,
  save,
  renew,
  photo = false,
}: {
  person: EmployeeRow;
  save: (change: Change) => Promise<ActionResult>;
  renew?: (opts: RenewOpts) => Promise<ActionResult>;
  photo?: boolean;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [reason, setReason] = useState<CardReplaceReason>('LOST');
  const [note, setNote] = useState('');
  const [confirmCode, setConfirmCode] = useState('');

  const run = (fn: () => Promise<ActionResult>, onOk?: () => void) =>
    start(async () => {
      setError(null);
      try {
        const res = await fn();
        if (!res.ok) setError(res.error);
        else onOk?.();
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
  const crop = usePortraitCrop(upload);

  const expectedCode = (person.employee_code ?? '').trim().toUpperCase();
  const codeMatches = Boolean(expectedCode) && confirmCode.trim().toUpperCase() === expectedCode;

  const closeReplace = () => {
    setReplaceOpen(false);
    setReason('LOST');
    setNote('');
    setConfirmCode('');
  };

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

      {renew ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1">
          <Button variant="outline" disabled={pending} onClick={() => setReplaceOpen(true)}>
            <RefreshCw aria-hidden /> Replace lost/stolen card
          </Button>
          <span className="text-xs text-muted">To stop access temporarily without breaking the printed card, switch Active off instead.</span>
        </div>
      ) : (
        <p className="pt-1 text-xs text-muted">
          The printed PVC card QR stays permanent when details change. Only the owner can replace a lost or stolen card from Admin &rarr; Permanent ID cards.
        </p>
      )}

      {renew ? (
        <FloatingDialog
          open={replaceOpen}
          onClose={closeReplace}
          size="md"
          busy={pending}
          focusSelector={null}
          title="Replace lost or stolen PVC card?"
          note={`${person.full_name} (${expectedCode})`}
          footer={
            <DialogActions>
              <Button variant="ghost" disabled={pending} onClick={closeReplace}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={pending || !codeMatches}
                onClick={() =>
                  run(
                    () => renew({ reason, note: note.trim() || undefined }),
                    closeReplace,
                  )
                }
              >
                {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Permanently replace QR
              </Button>
            </DialogActions>
          }
        >
          <div className="flex flex-col gap-4">
            <Alert tone="error" className="flex items-start gap-2.5">
              <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
              <span className="text-sm leading-relaxed">
                This permanently breaks the printed QR on {person.full_name}’s current PVC card. Use this <strong>only</strong> for a lost or stolen card — you must print a new card afterwards. The old token is kept in Permanent ID cards history for audit/undo.
              </span>
            </Alert>
            <Field label="Reason">
              <Select value={reason} onChange={(e) => setReason(e.target.value as CardReplaceReason)}>
                {CARD_REPLACE_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {CARD_REPLACE_REASON_LABEL[r]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Note (optional)">
              <Input value={note} maxLength={240} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Reported lost on 23 Dec" />
            </Field>
            <Field label={`Type ${expectedCode} to confirm`} hint="Prevents accidentally breaking a 5-year printed PVC card.">
              <Input
                value={confirmCode}
                autoCapitalize="characters"
                spellCheck={false}
                onChange={(e) => setConfirmCode(e.target.value.toUpperCase())}
                placeholder={expectedCode}
                className="uppercase tracking-wide tabular-nums"
              />
            </Field>
          </div>
        </FloatingDialog>
      ) : null}

      {error ? <Alert tone="error">{error}</Alert> : null}
      {photo ? <PortraitCropper {...crop.cropperProps} /> : null}
    </div>
  );
}
