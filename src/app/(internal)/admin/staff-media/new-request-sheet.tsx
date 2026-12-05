'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { Camera, Loader2 } from 'lucide-react';
import { Sheet } from '@/components/sheet';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import { TEAM_ROLES, canAddMarketing, suggestedRole, type TeamRole } from '@/lib/auth/permissions';
import { uploadRequestPhoto } from '@/lib/images/staff-photo';
import { ROLE_LABEL } from '@/lib/types';
import { upperCaseInput } from '@/lib/utils';
import { ORGANISATIONS, staffRequestSchema } from '@/lib/validation/employee';
import { submitStaffRequest } from '../../pending/actions';
import { Portrait } from './portrait';

/** list_active_managers: all Graphics is told about a manager. */
export type ManagerOption = { id: string; full_name: string; department: string | null };

/**
 * Graphics' new person: photo and card details. It creates no account. The chosen manager (or the owner) approves it on their
 * Pending page, sets the role's switches and the first password.
 */
export function NewRequestSheet({ open, managers, onClose, onSent }: { open: boolean; managers: ManagerOption[]; onClose: () => void; onSent: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="New staff request" note="Their manager approves it before the account exists." focusField={false} className="lg:w-[34rem]">
      <RequestForm managers={managers} onSent={onSent} />
    </Sheet>
  );
}

type Errors = Partial<Record<'full_name' | 'employee_code' | 'organisation' | 'target_manager_id' | 'phone' | 'avatar_path' | 'designation', string>>;

const empty = { full_name: '', employee_code: '', designation: '', organisation: 'Indfurn', target_manager_id: '', target_role: 'sales_staff' as TeamRole, phone: '', show_phone_on_card: false };

function RequestForm({ managers, onSent }: { managers: ManagerOption[]; onSent: () => void }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState(empty);
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState<string | null>(null);
  const [sending, startSending] = useTransition();
  const set = (patch: Partial<typeof empty>) => setForm((f) => ({ ...f, ...patch }));

  useEffect(() => {
    if (!photo) return setPreview(null);
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const manager = managers.find((m) => m.id === form.target_manager_id);
  const roles = TEAM_ROLES.filter((r) => r !== 'marketing_staff' || canAddMarketing(manager?.department));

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

  if (!managers.length) return <Alert>There is no manager who can approve staff yet. The owner adds managers under Staff.</Alert>;

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <div className="flex flex-col items-center gap-2">
        <Portrait name={form.full_name || '?'} src={preview} className="size-36" />
        <Button variant="outline" disabled={sending} onClick={() => fileInput.current?.click()}>
          <Camera aria-hidden /> {photo ? 'Replace photo' : 'Add ID photo'}
        </Button>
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
            if (file) setPhoto(file);
          }}
        />
        {errors.avatar_path && !photo ? <p className="text-xs font-medium text-danger">{errors.avatar_path}</p> : null}
      </div>

      <Field label="Full name" error={errors.full_name}>
        <Input name="full_name" autoComplete="off" value={form.full_name} onChange={(e) => set({ full_name: e.target.value })} />
      </Field>
      <Field label="Staff ID" error={errors.employee_code}>
        <Input
          name="employee_code"
          placeholder="IN1042"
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
      <Field label="Organisation" error={errors.organisation}>
        <Select name="organisation" value={form.organisation} onChange={(e) => set({ organisation: e.target.value })}>
          {ORGANISATIONS.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Reporting manager" error={errors.target_manager_id} hint={manager ? `Department: ${manager.department ?? 'not set'}` : 'The department comes from the manager.'}>
        <Select
          name="target_manager_id"
          value={form.target_manager_id}
          onChange={(e) => {
            const picked = managers.find((m) => m.id === e.target.value);
            set({ target_manager_id: e.target.value, target_role: suggestedRole(picked?.department) });
          }}
        >
          <option value="">Choose a manager</option>
          {managers.map((m) => (
            <option key={m.id} value={m.id}>
              {m.full_name}
              {m.department ? ` · ${m.department}` : ''}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Role">
        <Select name="target_role" value={form.target_role} onChange={(e) => set({ target_role: e.target.value as TeamRole })}>
          {roles.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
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

      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" disabled={sending}>
        {sending ? <Loader2 className="animate-spin" aria-hidden /> : null} {sending ? 'Sending…' : 'Send to manager'}
      </Button>
    </form>
  );
}
