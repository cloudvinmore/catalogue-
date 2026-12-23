'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Crop, Loader2, Printer, Trash2 } from 'lucide-react';
import { DialogActions, FloatingDialog, useFooterSlot } from '@/components/floating-dialog';
import { EntityPicker } from '@/components/staff/entity-picker';
import { CardPreview, printIdCards, toCard } from '@/components/staff/id-card';
import { PortraitCropper, usePortraitCrop } from '@/components/staff/portrait-cropper';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import { uploadStaffPhoto } from '@/lib/images/staff-photo';
import type { CardQrStyle } from '@/lib/qr/card-qr';
import { staffMediaSchema } from '@/lib/validation/employee';
import { saveStaffMedia } from './actions';
import { Portrait } from './portrait';
import type { MediaStaff } from './staff-media-view';

/** `confirm`: the Pending queue, where the job is the missing photo and the button says so. */
export function StaffMediaSheet({
  person,
  onClose,
  onSaved,
  onSavedAndNext,
  hasNext = false,
  confirm = false,
}: {
  person: MediaStaff | null;
  onClose: () => void;
  onSaved: () => void;
  onSavedAndNext?: () => void;
  hasNext?: boolean;
  confirm?: boolean;
}) {
  // The dialog keeps its content for the 160 ms it takes to leave, so keep showing the last person until it is gone.
  const [shown, setShown] = useState(person);
  if (person && person !== shown) setShown(person);
  const [saving, setSaving] = useState(false);
  const { slot, el } = useFooterSlot();
  const who = person ?? shown;
  const note = who ? [who.employee_code, who.manager_name ? `Reports to ${who.manager_name}` : null].filter(Boolean).join(', ') : undefined;
  return (
    <FloatingDialog open={!!person} onClose={onClose} title={who?.full_name ?? 'Staff'} note={note} size="lg" focusSelector={null} busy={saving} footer={slot}>
      {shown ? <Editor key={shown.id} person={shown} onClose={onClose} onSaved={onSaved} onSavedAndNext={onSavedAndNext} hasNext={hasNext} confirm={confirm} footerEl={el} onBusyChange={setSaving} /> : null}
    </FloatingDialog>
  );
}

/** What goes on the badge from here: only public/opt-in fields (never hidden phones, DOJ, blood group, or emergency numbers). */
const cardOf = (p: MediaStaff) => ({
  ...p,
  phone: p.show_phone_on_card ? p.phone : null,
  doj: null,
  blood_group: null,
  emergency_phone: null,
});

type Errors = Partial<Record<'full_name' | 'designation' | 'phone', string>>;

function Editor({
  person,
  onClose,
  onSaved,
  onSavedAndNext,
  hasNext,
  confirm,
  footerEl,
  onBusyChange,
}: {
  person: MediaStaff;
  onClose: () => void;
  onSaved: () => void;
  onSavedAndNext?: () => void;
  hasNext: boolean;
  confirm: boolean;
  /** The dialog's pinned footer: the buttons are drawn into it (they submit this form by id). */
  footerEl: HTMLElement | null;
  onBusyChange: (busy: boolean) => void;
}) {
  const formId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const nextAfterSave = useRef(false);
  const [form, setForm] = useState({
    full_name: person.full_name,
    designation: person.designation ?? '',
    organisation: person.organisation ?? '',
    phone: person.phone ?? '',
    show_phone_on_card: person.show_phone_on_card,
  });
  // undefined = keep the current photo, null = remove it, a File = replace it (always the cropper's 600 x 750 result). Nothing is written until Save.
  const [photo, setPhoto] = useState<File | null | undefined>(undefined);
  const [preview, setPreview] = useState<string | null>(null);
  const crop = usePortraitCrop(setPhoto);
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const [printing, setPrinting] = useState(false);
  const [qrStyle, setQrStyle] = useState<CardQrStyle>('logo');

  useEffect(() => {
    onBusyChange(saving);
    return () => onBusyChange(false);
  }, [saving, onBusyChange]);

  useEffect(() => {
    if (!photo) return setPreview(null);
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const src = photo === undefined ? person.avatarUrl : preview;
  const dirty =
    photo !== undefined ||
    form.full_name !== person.full_name ||
    form.designation !== (person.designation ?? '') ||
    form.organisation !== (person.organisation ?? '') ||
    form.phone !== (person.phone ?? '') ||
    form.show_phone_on_card !== person.show_phone_on_card;
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent | undefined)?.submitter as HTMLButtonElement | null;
    const goNext = submitter?.dataset?.next === '1' || (submitter?.dataset?.next !== '0' && nextAfterSave.current);
    nextAfterSave.current = false;
    const values = { id: person.id, ...form, ...(person.phoneEnds === undefined ? {} : { keep_phone: true }), avatar_path: photo === null ? null : person.avatar_path };
    const parsed = staffMediaSchema.safeParse(values);
    if (!parsed.success) {
      const next: Errors = {};
      for (const issue of parsed.error.issues) next[issue.path[0] as keyof Errors] ??= issue.message;
      setErrors(next);
      event.currentTarget.querySelector<HTMLElement>(`[name="${String(parsed.error.issues[0].path[0])}"]`)?.focus();
      return;
    }
    setErrors({});
    setError(null);
    startSaving(async () => {
      try {
        if (photo) {
          const path = await uploadStaffPhoto(person.id, photo);
          if (!path) return setError('The photo did not upload. Try a different picture.');
          values.avatar_path = path;
        }
        const res = await saveStaffMedia(values);
        if (!res.ok) return setError(res.error);
        if (confirm && goNext && onSavedAndNext) onSavedAndNext();
        else onSaved();
      } catch {
        setError('That did not save. Check the connection and try again.');
      }
    });
  }

  async function print() {
    setPrinting(true);
    setError(null);
    try {
      await printIdCards([cardOf(person)], `indfurn-id-card-${person.employee_code}-${qrStyle}.pdf`, { qrStyle });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to create the card PDF. Please try again.');
    } finally {
      setPrinting(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <form id={formId} onSubmit={save} noValidate className="flex flex-col gap-4">
        <div className="flex flex-col items-center gap-3">
          <Portrait name={form.full_name || person.full_name} src={src} className="size-40" />
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="outline" disabled={saving} onClick={() => fileInput.current?.click()}>
              <Camera aria-hidden /> {src ? 'Replace photo' : 'Upload photo'}
            </Button>
            {photo && crop.canAdjust ? (
              <Button variant="outline" disabled={saving} onClick={crop.adjust}>
                <Crop aria-hidden /> Adjust crop
              </Button>
            ) : null}
            {src ? (
              <Button
                variant="ghost"
                disabled={saving}
                onClick={() => {
                  crop.forget();
                  setPhoto(person.avatar_path ? null : undefined);
                }}
              >
                <Trash2 aria-hidden /> Remove photo
              </Button>
            ) : null}
            {photo !== undefined ? (
              <Button
                variant="ghost"
                disabled={saving}
                onClick={() => {
                  crop.forget();
                  setPhoto(undefined);
                }}
              >
                Undo
              </Button>
            ) : null}
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) crop.pick(file); // frame it first: nothing is chosen until "Use this photo"
            }}
          />
        </div>

        <Field label="Full name" error={errors.full_name}>
          <Input name="full_name" autoComplete="off" value={form.full_name} onChange={(e) => set({ full_name: e.target.value })} />
        </Field>
        <Field label="Designation" error={errors.designation}>
          <Input name="designation" autoComplete="off" value={form.designation} onChange={(e) => set({ designation: e.target.value })} />
        </Field>
        <EntityPicker value={form.organisation} code={person.employee_code} onChange={(organisation) => set({ organisation })} />
        {person.phoneEnds === undefined ? (
          <Field label="Work phone (optional)" error={errors.phone}>
            <Input name="phone" type="tel" inputMode="tel" autoComplete="off" value={form.phone} onChange={(e) => set({ phone: e.target.value })} />
          </Field>
        ) : (
          <p className="text-sm text-muted">{person.phoneEnds ? `Work phone ending ${person.phoneEnds}. Their manager can change it.` : 'No work phone saved.'}</p>
        )}
        <div className="flex min-h-11 items-center justify-between gap-3 text-sm">
          <span>Show work phone on public ID card</span>
          <Switch checked={form.show_phone_on_card} aria-label="Show work phone on public ID card" disabled={saving} onCheckedChange={(on) => set({ show_phone_on_card: on })} />
        </div>

      </form>

      {person.phoneEnds === undefined ? (
      <section aria-label="Staff ID card" className="flex flex-col gap-3 border-t border-line pt-4">
        <h3 className="text-sm font-semibold">Staff ID card</h3>
        <CardPreview card={toCard({ ...cardOf(person), avatarUrl: src })} qrStyle={qrStyle} onQrStyleChange={setQrStyle} />
        <p className="text-xs text-muted">
          {dirty ? 'The photo above is a preview. Save your changes before downloading the card. ' : ''}
          {person.is_active ? '' : 'This account is switched off, so the public card shows it as inactive. '}
          Cards printed here leave out joining date, blood group and emergency number. The owner prints those from Staff.
        </p>
        <Button variant="outline" disabled={printing || dirty || saving} onClick={print}>
          {printing ? <Loader2 className="animate-spin" aria-hidden /> : <Printer aria-hidden />} Download card PDF
        </Button>
      </section>
      ) : null}

      <PortraitCropper {...crop.cropperProps} />

      {footerEl
        ? createPortal(
            <div className="flex flex-col gap-3">
              {error ? <Alert tone="error">{error}</Alert> : null}
              <DialogActions>
                <Button variant="outline" disabled={saving} onClick={onClose}>
                  Cancel
                </Button>
                {confirm ? (
                  <>
                    <Button
                      type="submit"
                      form={formId}
                      data-next="0"
                      variant={hasNext && onSavedAndNext ? 'outline' : 'default'}
                      disabled={saving || !photo}
                      onClick={() => {
                        nextAfterSave.current = false;
                      }}
                    >
                      {saving ? <Loader2 className="animate-spin" aria-hidden /> : null} {saving ? 'Saving…' : 'Save'}
                    </Button>
                    {hasNext && onSavedAndNext ? (
                      <Button
                        type="submit"
                        form={formId}
                        data-next="1"
                        disabled={saving || !photo}
                        onClick={() => {
                          nextAfterSave.current = true;
                        }}
                      >
                        {saving ? <Loader2 className="animate-spin" aria-hidden /> : null}
                        {saving ? 'Saving…' : 'Save and next'}
                      </Button>
                    ) : null}
                  </>
                ) : (
                  <Button type="submit" form={formId} disabled={saving || !dirty}>
                    {saving ? <Loader2 className="animate-spin" aria-hidden /> : null} {saving ? 'Saving…' : 'Save changes'}
                  </Button>
                )}
              </DialogActions>
            </div>,
            footerEl,
          )
        : null}
    </div>
  );
}
