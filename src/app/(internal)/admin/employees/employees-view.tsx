'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { KeyRound, Loader2, Printer, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Checkbox, Field, Input, Select } from '@/components/ui/form';
import { BLOOD_GROUPS, employeeSchema, type EmployeeInput } from '@/lib/validation/employee';
import { buildStaffCardText, type StaffCard } from '@/lib/auth/employee';
import { barcodeDataUrl, buildIdCardPdf, cardQrDataUrl } from '@/lib/qr/id-card';
import { INTERNAL_ROLES, ROLE_LABEL, type EmployeeRow, type InternalRole } from '@/lib/types';
import { buildStickerPdf, downloadBlob, type StickerLayout } from '@/lib/qr/stickers';
import { cn } from '@/lib/utils';
import { createEmployee, resetEmployeePassword, setEmployeeActive, updateEmployee } from './actions';

type CodeType = 'qr-full' | 'qr-code' | 'barcode' | 'card';

const toCard = (e: EmployeeRow): StaffCard => ({
  full_name: e.full_name,
  employee_code: e.employee_code ?? '',
  designation: e.designation,
  organisation: e.organisation,
  department: e.department,
  doj: e.doj,
  blood_group: e.blood_group,
  phone: e.phone,
  emergency_phone: e.emergency_phone,
});

export function EmployeesView({ employees, currentUserId }: { employees: EmployeeRow[]; currentUserId: string }) {
  const [showCreate, setShowCreate] = useState(employees.length <= 1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [layout, setLayout] = useState<StickerLayout>('A4_24');
  const [printing, setPrinting] = useState(false);
  const [codeType, setCodeType] = useState<CodeType>('card');

  async function printQr() {
    const chosen = employees.filter((e) => selected.has(e.id) && e.employee_code);
    if (!chosen.length) return;
    setPrinting(true);
    try {
      const blob =
        codeType === 'card'
          ? await buildIdCardPdf(chosen.map(toCard))
          : await buildStickerPdf(
              chosen.map((e) => ({
                kind: codeType === 'barcode' ? ('barcode' as const) : ('qr' as const),
                qr: codeType === 'qr-full' ? buildStaffCardText(toCard(e)) : e.employee_code!,
                title: e.full_name,
                lines: [e.employee_code!, e.designation ?? ROLE_LABEL[e.role], 'INDFURN staff ID'],
              })),
              layout,
            );
      downloadBlob(blob, `indfurn-staff-id-${codeType}-${new Date().toISOString().slice(0, 10)}.pdf`);
    } finally {
      setPrinting(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => setShowCreate((s) => !s)} variant={showCreate ? 'outline' : 'default'}>
          <UserPlus /> {showCreate ? 'Close form' : 'Add staff member'}
        </Button>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Select value={codeType} onChange={(e) => setCodeType(e.target.value as CodeType)} className="w-auto" aria-label="What to print">
            <option value="card">ID card (QR and barcode)</option>
            <option value="qr-full">Full details QR labels</option>
            <option value="qr-code">ID-only QR labels</option>
            <option value="barcode">Staff ID barcode labels</option>
          </Select>
          <Select value={layout} onChange={(e) => setLayout(e.target.value as StickerLayout)} disabled={codeType === 'card'} className="w-auto" aria-label="Label format">
            <option value="A4_24">A4 · 24 per sheet</option>
            <option value="A4_40">A4 · 40 per sheet</option>
            <option value="T50x50">Thermal 50 × 50 mm</option>
            <option value="T50x25">Thermal 50 × 25 mm (barcode or ID-only QR)</option>
          </Select>
          <Button variant="outline" onClick={printQr} disabled={!selected.size || printing}>
            {printing ? <Loader2 className="animate-spin" /> : <Printer />} Print ({selected.size})
          </Button>
        </div>
      </div>

      {showCreate ? <CreateEmployee onDone={() => setShowCreate(false)} /> : null}

      <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
        {employees.map((e) => (
          <EmployeeItem
            key={e.id}
            employee={e}
            isSelf={e.id === currentUserId}
            selected={selected.has(e.id)}
            onSelect={(on) =>
              setSelected((prev) => {
                const next = new Set(prev);
                if (on) next.add(e.id);
                else next.delete(e.id);
                return next;
              })
            }
          />
        ))}
      </ul>
    </div>
  );
}

function CreateEmployee({ onDone }: { onDone: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState, reset } = useForm<EmployeeInput>({
    resolver: zodResolver(employeeSchema),
    defaultValues: {
      employee_code: '',
      full_name: '',
      phone: '',
      designation: '',
      department: '',
      organisation: 'Indfurn',
      doj: '',
      blood_group: '',
      emergency_phone: '',
      role: 'sales_staff',
      password: '',
    },
  });
  const err = formState.errors;

  return (
    <Card>
      <CardHeader>
        <CardTitle>New staff member</CardTitle>
        <p className="text-sm text-muted">Share the starting password in person. Staff can ask the admin to reset it any time.</p>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-4 sm:grid-cols-3"
          onSubmit={handleSubmit((data) =>
            start(async () => {
              setError(null);
              const res = await createEmployee(data);
              if (!res.ok) return setError(res.error);
              reset();
              onDone();
              router.refresh();
            }),
          )}
        >
          <Field label="Employee ID" error={err.employee_code?.message}>
            <Input {...register('employee_code')} placeholder="IN1026" className="uppercase" />
          </Field>
          <Field label="Full name" error={err.full_name?.message}>
            <Input {...register('full_name')} />
          </Field>
          <Field label="Mobile" error={err.phone?.message} hint="Spaces and +91 are fine">
            <Input {...register('phone')} inputMode="tel" autoComplete="off" />
          </Field>
          <Field label="Designation" error={err.designation?.message}>
            <Input {...register('designation')} placeholder="Sales Executive" />
          </Field>
          <Field label="Department" error={err.department?.message}>
            <Input {...register('department')} placeholder="Showroom" />
          </Field>
          <Field label="Organisation" error={err.organisation?.message}>
            <Input {...register('organisation')} />
          </Field>
          <Field label="Date of joining" error={err.doj?.message}>
            <Input type="date" {...register('doj')} />
          </Field>
          <Field label="Blood group" error={err.blood_group?.message}>
            <Select {...register('blood_group')}>
              <option value="">Not set</option>
              {BLOOD_GROUPS.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Emergency number" error={err.emergency_phone?.message}>
            <Input {...register('emergency_phone')} inputMode="tel" autoComplete="off" />
          </Field>
          <Field label="App role" error={err.role?.message}>
            <Select {...register('role')}>
              {INTERNAL_ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Starting password" error={err.password?.message} hint="8+ characters with a letter and a number">
            <Input type="text" autoComplete="new-password" {...register('password')} />
          </Field>
          <div className="flex items-end gap-2 sm:col-span-2">
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : null} Create account
            </Button>
            {error ? <span className="text-sm text-danger">{error}</span> : null}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function EmployeeItem({
  employee: e,
  isSelf,
  selected,
  onSelect,
}: {
  employee: EmployeeRow;
  isSelf: boolean;
  selected: boolean;
  onSelect: (on: boolean) => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [form, setForm] = useState({
    full_name: e.full_name,
    phone: e.phone ?? '',
    designation: e.designation ?? '',
    department: e.department ?? '',
    organisation: e.organisation ?? '',
    doj: e.doj ?? '',
    blood_group: e.blood_group ?? '',
    emergency_phone: e.emergency_phone ?? '',
    role: e.role as InternalRole,
  });
  const [newPassword, setNewPassword] = useState('');

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, okText: string) =>
    start(async () => {
      const res = await fn();
      setMsg(res.ok ? { tone: 'ok', text: okText } : { tone: 'error', text: res.error ?? 'Failed' });
      if (res.ok) router.refresh();
    });

  return (
    <li className={cn('p-3', !e.is_active && 'bg-paper')}>
      <div className="flex flex-wrap items-center gap-3">
        <input type="checkbox" aria-label={`Select ${e.full_name}`} checked={selected} onChange={(ev) => onSelect(ev.target.checked)} className="size-4 accent-[var(--ink)]" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">
            {e.full_name} {isSelf ? <span className="text-xs font-normal text-muted">(you)</span> : null}
          </p>
          <p className="text-sm text-muted">
            {e.employee_code}, {e.designation ?? 'no designation'}
            {e.phone ? `, ${e.phone}` : ''}
          </p>
        </div>
        <Badge>{ROLE_LABEL[e.role]}</Badge>
        {!e.is_active ? <Badge className="border-danger/40 text-danger">Inactive</Badge> : null}
        <Button variant="ghost" size="sm" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? 'Close' : 'Manage'}
        </Button>
      </div>

      {open ? (
        <div className="mt-3 grid gap-3 rounded-md border border-line bg-surface p-3 sm:grid-cols-3">
          <Field label="Full name">
            <Input value={form.full_name} onChange={(ev) => setForm({ ...form, full_name: ev.target.value })} />
          </Field>
          <Field label="Mobile">
            <Input value={form.phone} inputMode="tel" onChange={(ev) => setForm({ ...form, phone: ev.target.value })} />
          </Field>
          <Field label="App role">
            <Select value={form.role} disabled={isSelf} onChange={(ev) => setForm({ ...form, role: ev.target.value as InternalRole })}>
              {INTERNAL_ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Designation">
            <Input value={form.designation} onChange={(ev) => setForm({ ...form, designation: ev.target.value })} />
          </Field>
          <Field label="Department">
            <Input value={form.department} onChange={(ev) => setForm({ ...form, department: ev.target.value })} />
          </Field>
          <Field label="Organisation">
            <Input value={form.organisation} onChange={(ev) => setForm({ ...form, organisation: ev.target.value })} />
          </Field>
          <Field label="Date of joining">
            <Input type="date" value={form.doj} onChange={(ev) => setForm({ ...form, doj: ev.target.value })} />
          </Field>
          <Field label="Blood group">
            <Select value={form.blood_group} onChange={(ev) => setForm({ ...form, blood_group: ev.target.value })}>
              <option value="">Not set</option>
              {BLOOD_GROUPS.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Emergency number">
            <Input value={form.emergency_phone} inputMode="tel" onChange={(ev) => setForm({ ...form, emergency_phone: ev.target.value })} />
          </Field>
          <div className="flex items-end">
            <Button variant="dark" disabled={pending} onClick={() => run(() => updateEmployee({ id: e.id, ...form }), 'Details saved.')}>
              Save details
            </Button>
          </div>
          <Field label="New password" hint="8+ characters with a letter and a number" className="sm:col-span-2">
            <Input type="text" autoComplete="new-password" value={newPassword} onChange={(ev) => setNewPassword(ev.target.value)} />
          </Field>
          <div className="flex items-end">
            <Button
              variant="outline"
              disabled={pending || !newPassword}
              onClick={() => run(async () => {
                const r = await resetEmployeePassword(e.id, newPassword);
                if (r.ok) setNewPassword('');
                return r;
              }, 'Password changed. Share it with the staff member in person.')}
            >
              <KeyRound /> Set password
            </Button>
          </div>
          <div className="sm:col-span-3">
            <CardPreview card={toCard(e)} />
          </div>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-3">
            {!isSelf ? (
              <Checkbox
                label={e.is_active ? 'Account active (untick to block sign-in)' : 'Account blocked (tick to allow sign-in)'}
                checked={e.is_active}
                disabled={pending}
                onChange={(ev) => run(() => setEmployeeActive(e.id, ev.target.checked), ev.target.checked ? 'Account activated.' : 'Account blocked and signed out.')}
              />
            ) : null}
            {pending ? <Loader2 className="size-4 animate-spin" /> : null}
            {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}

/** Shows the two codes that go on this person's card: the full-details QR and the Staff ID barcode. */
function CardPreview({ card }: { card: StaffCard }) {
  const [urls, setUrls] = useState<{ qr: string; bar: string } | null>(null);
  const key = JSON.stringify(card);

  useEffect(() => {
    let live = true;
    void Promise.all([cardQrDataUrl(card, 360), barcodeDataUrl(card.employee_code, { height: 70 })]).then(([qr, bar]) => live && setUrls({ qr, bar }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return (
    <div className="flex flex-wrap items-center gap-5 rounded-xl border border-line bg-paper p-3">
      <figure className="flex flex-col items-center gap-1">
        {urls ? <img src={urls.qr} alt={`Full details QR for ${card.full_name}`} className="size-32 rounded-md bg-white" /> : <div className="size-32 rounded-md bg-white" />}
        <figcaption className="text-xs text-muted">Full details QR</figcaption>
      </figure>
      <figure className="flex flex-col items-center gap-1">
        {urls ? <img src={urls.bar} alt={`Staff ID barcode for ${card.employee_code}`} className="h-20 max-w-full rounded-md bg-white" /> : <div className="h-20 w-56 rounded-md bg-white" />}
        <figcaption className="text-xs text-muted">Staff ID barcode ({card.employee_code})</figcaption>
      </figure>
      <p className="max-w-xs text-sm text-muted">Both only help find the account. Signing in still needs the password or Face ID / fingerprint.</p>
    </div>
  );
}
