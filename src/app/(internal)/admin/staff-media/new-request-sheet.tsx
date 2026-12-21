'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Crop, Loader2 } from 'lucide-react';
import { DialogActions, FloatingDialog, useFooterSlot } from '@/components/floating-dialog';
import { EntityPicker } from '@/components/staff/entity-picker';
import { PortraitCropper, usePortraitCrop } from '@/components/staff/portrait-cropper';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import { DEFAULT_TEAM_ROLE, REQUEST_ROLES, canAddMarketing, type RequestRole } from '@/lib/auth/permissions';
import { uploadRequestPhoto } from '@/lib/images/staff-photo';
import { ROLE_LABEL } from '@/lib/types';
import { upperCaseInput } from '@/lib/utils';
import { entityOf } from '@/lib/entities';
import { staffRequestSchema } from '@/lib/validation/employee';
import { submitStaffRequest } from '../../pending/actions';
import { Portrait } from './portrait';

/** list_active_managers: all Graphics is told about a manager. */
export type ManagerOption = { id: string; full_name: string; department: string | null };

/**
 * Graphics' new person: photo and card details. It creates no account. The chosen manager (or the owner) approves it on their
 * Pending page, sets the role's switches and the first password.
 */
export function NewRequestSheet({ open, managers, onClose, onSent }: { open: boolean; managers: ManagerOption[]; onClose: () => void; onSent: () => void }) {
  const [sending, setSending] = useState(false);
  const { slot, el } = useFooterSlot();
  return (
    <FloatingDialog open={open} onClose={onClose} title="New staff request" note="Their manager approves it before the account exists." size="lg" focusSelector={null} busy={sending} footer={slot}>
      <RequestForm managers={managers} onSent={onSent} onClose={onClose} footerEl={el} onBusyChange={setSending} />
    </FloatingDialog>
  );
}

type Errors = Partial<Record<'full_name' | 'employee_code' | 'organisation' | 'target_role' | 'target_manager_id' | 'phone' | 'avatar_path' | 'designation', string>>;

const empty = { full_name: '', employee_code: '', designation: '', organisation: 'Indfurn', target_manager_id: '', target_role: 'sales_staff' as RequestRole, phone: '', show_phone_on_card: false };

function RequestForm({ managers, onSent, onClose, footerEl, onBusyChange }: { managers: ManagerOption[]; onSent: () => void; onClose: () => void; footerEl: HTMLElement | null; onBusyChange: (busy: boolean) => void }) {
  const formId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState(empty);
  const [photo, setPhoto] = useState<File | null>(null); // the cropper's 600 x 750 result
  const [preview, setPreview] = useState<string | null>(null);
  const crop = usePortraitCrop(setPhoto);
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState<string | null>(null);
  const [sending, startSending] = useTransition();
  const set = (patch: Partial<typeof empty>) => setForm((f) => ({ ...f, ...patch }));

  useEffect(() => {
    onBusyChange(sending);
    return () => onBusyChange(false);
  }, [sending, onBusyChange]);

  useEffect(() => {
    if (!photo) return setPreview(null);
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const manager = managers.find((m) => m.id === form.target_manager_id);
  const roles = REQUEST_ROLES.filter((r) => r !== 'marketing_staff' || canAddMarketing(manager?.department));

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    // A new id on every attempt: a retry never overwrites the portrait of a request that may already have been stored.
    const id = crypto.randomUUID();
    const parsed = staffRequestSchema.safeParse({ id, ...form, avatar_path: `requests/${id}.webp` });
    const next: Errors = {};
    if (!parsed.success) for (const issue of parsed.error.issues) next[issue.path[0] as keyof Errors] ??= issue.message;
    if (!photo) next.avatar_path = 'Add the ID photo';
    if (!parsed.success || !photo) {
      setErrors(next);
      const first = Object.keys(next).find((k) => k !== 'avatar_path');
      if (first) element.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return;
    }
    setErrors({});
    setError(null);
    startSending(async () => {
      try {
        if (!(await uploadRequestPhoto(id, photo))) return setError('The photo did not upload. Try a different picture.');
        const res = await submitStaffRequest(parsed.data);
        if (!res.ok) return setError(res.error);
        onSent();
      } catch {
        setError('That did not send. Check the connection and try again.');
      }
    });
  }

  return (
    <>
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-4">
        <div className="flex flex-col items-center gap-2">
          <Portrait name={form.full_name || '?'} src={preview} className="size-36" />
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="outline" disabled={sending} onClick={() => fileInput.current?.click()}>
              <Camera aria-hidden /> {photo ? 'Replace photo' : 'Add ID photo'}
            </Button>
            {photo && crop.canAdjust ? (
              <Button variant="outline" disabled={sending} onClick={crop.adjust}>
                <Crop aria-hidden /> Adjust crop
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
              if (file) crop.pick(file); // frame it first: the photo is set only on "Use this photo"
            }}
          />
          {errors.avatar_path && !photo ? <p className="text-xs font-medium text-danger">{errors.avatar_path}</p> : null}
        </div>

        <Field label="Full name" error={errors.full_name}>
          <Input name="full_name" autoComplete="off" value={form.full_name} onChange={(e) => set({ full_name: e.target.value })} />
        </Field>
        <EntityPicker value={form.organisation} onChange={(organisation) => set({ organisation })} error={errors.organisation} />
        <Field label="Staff ID" error={errors.employee_code}>
          <Input
            name="employee_code"
            placeholder={`${entityOf({ organisation: form.organisation }).idPrefix}1042`}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            className="uppercase tracking-wide"
            value={form.employee_code}
            onChange={(e) => set({ employee_code: upperCaseInput(e) })}
          />
        </Field>
        <Field label="Designation" error={errors.designation}>
          <Input name="designation" autoComplete="off" value={form.designation} onChange={(e) => set({ designation: e.target.value })} />
        </Field>
        <Field label="Role" error={errors.target_role}>
          <Select
            name="target_role"
            value={form.target_role}
            onChange={(e) => set({ target_role: e.target.value as RequestRole })}
          >
            {roles.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Reporting manager"
          error={errors.target_manager_id}
          hint={manager ? `Department: ${manager.department ?? 'not set'}` : managers.length ? 'The department comes from the manager.' : 'There is no manager yet. The owner adds managers under Staff.'}
        >
          <Select name="target_manager_id" value={form.target_manager_id} onChange={(e) => set({ target_manager_id: e.target.value, target_role: DEFAULT_TEAM_ROLE })}>
            <option value="">Choose a manager</option>
            {managers.map((m) => (
              <option key={m.id} value={m.id}>
                {m.full_name}
                {m.department ? ` · ${m.department}` : ''}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Work phone (optional)" error={errors.phone}>
          <Input name="phone" type="tel" inputMode="tel" autoComplete="off" value={form.phone} onChange={(e) => set({ phone: e.target.value })} />
        </Field>
        <div className="flex min-h-11 items-center justify-between gap-3 text-sm">
          <span>Show work phone on public ID card</span>
          <Switch checked={form.show_phone_on_card} aria-label="Show work phone on public ID card" disabled={sending} onCheckedChange={(on) => set({ show_phone_on_card: on })} />
        </div>
      </form>
      <PortraitCropper {...crop.cropperProps} />
      {footerEl
        ? createPortal(
            <div className="flex flex-col gap-3">
              {error ? <Alert tone="error">{error}</Alert> : null}
              <DialogActions>
                <Button variant="outline" disabled={sending} onClick={onClose}>
                  Cancel
                </Button>
                <Button type="submit" form={formId} disabled={sending}>
                  {sending ? <Loader2 className="animate-spin" aria-hidden /> : null} {sending ? 'Sending…' : 'Send to manager'}
                </Button>
              </DialogActions>
            </div>,
            footerEl,
          )
        : null}
    </>
  );
}
