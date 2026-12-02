'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ChevronDown, KeyRound, Loader2, Printer, Search, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Field, Input, Select } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import { CardPreview, printIdCards, toCard } from '@/components/staff/id-card';
import { PermissionSwitches } from '@/components/staff/permission-switches';
import { DEPARTMENTS, defaultPermissions, effectivePermissions, sameDepartment, type PermissionSet } from '@/lib/auth/permissions';
import { BLOOD_GROUPS, employeeSchema, type EmployeeInput } from '@/lib/validation/employee';
import { buildStaffCardText } from '@/lib/auth/employee';
import { INTERNAL_ROLES, ROLE_LABEL, type EmployeeRow, type InternalRole } from '@/lib/types';
import { buildStickerPdf, downloadBlob, type StickerLayout } from '@/lib/qr/stickers';
import { cn } from '@/lib/utils';
import { createEmployee, resetEmployeePassword, setEmployeeActive, setEmployeePermissions, updateEmployee } from './actions';

type CodeType = 'qr-full' | 'qr-code' | 'barcode' | 'card';
type StatusFilter = 'All' | 'Active' | 'Inactive';
type DeptFilter = 'All' | (typeof DEPARTMENTS)[number];
const STATUSES: StatusFilter[] = ['All', 'Active', 'Inactive'];
const DEPT_FILTERS: DeptFilter[] = ['All', ...DEPARTMENTS];

/** People a person can report to: managers and the owner. */
const isLeader = (e: EmployeeRow) => e.role === 'manager' || e.role === 'super_admin';

function Pills<T extends string>({ label, value, options, counts, onChange }: { label: string; value: T; options: readonly T[]; counts: Record<string, number>; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:px-0">
      <div className="flex w-max gap-1.5">
        {options.map((o) => (
          <button
            key={o}
            type="button"
            aria-pressed={value === o}
            onClick={() => onChange(o)}
            className={cn(
              'press hit-44 inline-flex h-10 items-center rounded-full border px-3.5 text-sm font-medium whitespace-nowrap',
              value === o ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink hover:border-line-strong',
            )}
          >
            {o} <span className={cn('tabular-nums', value === o ? 'text-on-primary/75' : 'text-muted')}>{counts[o] ?? 0}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function EmployeesView({ employees, currentUserId }: { employees: EmployeeRow[]; currentUserId: string }) {
  const [showCreate, setShowCreate] = useState(employees.length <= 1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [layout, setLayout] = useState<StickerLayout>('A4_24');
  const [printing, setPrinting] = useState(false);
  const [codeType, setCodeType] = useState<CodeType>('card');
  const [dept, setDept] = useState<DeptFilter>('All');
  const [status, setStatus] = useState<StatusFilter>('All');
  const [q, setQ] = useState('');

  const leaders = useMemo(() => employees.filter(isLeader), [employees]);
  const nameOf = useMemo(() => new Map(employees.map((e) => [e.id, e.full_name])), [employees]);

  const needle = q.trim().toLowerCase();
  const inStatus = (e: EmployeeRow) => status === 'All' || (status === 'Active') === e.is_active;
  const inDept = (e: EmployeeRow, d: string) => d === 'All' || sameDepartment(e.department, d);
  const inSearch = (e: EmployeeRow) => !needle || `${e.full_name} ${e.employee_code} ${e.designation ?? ''}`.toLowerCase().includes(needle);
  const visible = employees.filter((e) => inDept(e, dept) && inStatus(e) && inSearch(e));

  // Each pill row counts what you would get after choosing it, given the other filters.
  const deptCounts: Record<string, number> = { All: employees.filter((e) => inStatus(e) && inSearch(e)).length };
  for (const d of DEPARTMENTS) deptCounts[d] = employees.filter((e) => inDept(e, d) && inStatus(e) && inSearch(e)).length;
  const statusCounts: Record<string, number> = { All: 0, Active: 0, Inactive: 0 };
  for (const e of employees) {
    if (!inDept(e, dept) || !inSearch(e)) continue;
    statusCounts.All++;
    statusCounts[e.is_active ? 'Active' : 'Inactive']++;
  }

  async function printQr() {
    const chosen = employees.filter((e) => selected.has(e.id) && e.employee_code);
    if (!chosen.length) return;
    setPrinting(true);
    try {
      if (codeType === 'card') {
        await printIdCards(chosen, `indfurn-staff-id-card-${new Date().toISOString().slice(0, 10)}.pdf`);
      } else {
        const blob = await buildStickerPdf(
          chosen.map((e) => ({
            kind: codeType === 'barcode' ? ('barcode' as const) : ('qr' as const),
            qr: codeType === 'qr-full' ? buildStaffCardText(toCard(e)) : e.employee_code!,
            title: e.full_name,
            lines: [e.employee_code!, e.designation ?? ROLE_LABEL[e.role], 'INDFURN staff ID'],
          })),
          layout,
        );
        downloadBlob(blob, `indfurn-staff-id-${codeType}-${new Date().toISOString().slice(0, 10)}.pdf`);
      }
    } finally {
      setPrinting(false);
    }
  }

  const allVisibleSelected = visible.length > 0 && visible.every((e) => selected.has(e.id));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => setShowCreate((s) => !s)} variant={showCreate ? 'outline' : 'default'}>
          <UserPlus /> {showCreate ? 'Close form' : 'Add staff member'}
        </Button>
        <div className="grid w-full grid-cols-[1fr_auto] gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center md:ml-auto">
          <Select value={codeType} onChange={(e) => setCodeType(e.target.value as CodeType)} className="col-span-2 w-full sm:w-auto" aria-label="What to print">
            <option value="card">ID card (QR and barcode)</option>
            <option value="qr-full">Full details QR labels</option>
            <option value="qr-code">ID-only QR labels</option>
            <option value="barcode">Staff ID barcode labels</option>
          </Select>
          <Select value={layout} onChange={(e) => setLayout(e.target.value as StickerLayout)} disabled={codeType === 'card'} className="min-w-0 w-full sm:w-auto sm:max-w-64" aria-label="Label format">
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

      {showCreate ? <CreateEmployee leaders={leaders} onDone={() => setShowCreate(false)} /> : null}

      <div className="flex flex-col gap-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, ID or designation" aria-label="Search staff" className="pl-10" />
        </div>
        <Pills label="Department" value={dept} options={DEPT_FILTERS} counts={deptCounts} onChange={setDept} />
        <Pills label="Status" value={status} options={STATUSES} counts={statusCounts} onChange={setStatus} />
      </div>

      <div className="flex items-center justify-between gap-2 text-sm text-muted">
        <p>
          {visible.length} {visible.length === 1 ? 'person' : 'people'}
        </p>
        <label className="inline-flex cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            className="size-4 accent-[var(--ink)]"
            checked={allVisibleSelected}
            onChange={(ev) =>
              setSelected((prev) => {
                const next = new Set(prev);
                for (const e of visible) {
                  if (ev.target.checked) next.add(e.id);
                  else next.delete(e.id);
                }
                return next;
              })
            }
          />
          Select all shown
        </label>
      </div>

      {visible.length ? (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
          {visible.map((e) => (
            <EmployeeItem
              key={e.id}
              employee={e}
              leaders={leaders}
              managerName={e.manager_id ? (nameOf.get(e.manager_id) ?? null) : null}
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
      ) : (
        <p className="rounded-lg border border-dashed border-line-strong bg-surface p-8 text-center text-sm text-muted">Nobody matches these filters.</p>
      )}
    </div>
  );
}

/** Department picker: the four departments, plus whatever free text the person already has. */
function DepartmentSelect({ value, onChange, id }: { value: string; onChange: (v: string) => void; id?: string }) {
  const known = (DEPARTMENTS as readonly string[]).some((d) => sameDepartment(d, value));
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Not set</option>
      {!known && value ? <option value={value}>{value}</option> : null}
      {DEPARTMENTS.map((d) => (
        <option key={d} value={d}>
          {d}
        </option>
      ))}
    </Select>
  );
}

function ManagerSelect({ value, onChange, leaders, selfId, id }: { value: string; onChange: (v: string) => void; leaders: EmployeeRow[]; selfId?: string; id?: string }) {
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Reports to the owner</option>
      {leaders
        .filter((l) => l.role === 'manager' && l.id !== selfId)
        .map((l) => (
          <option key={l.id} value={l.id}>
            {l.full_name} ({l.employee_code}){l.department ? `, ${l.department}` : ''}
          </option>
        ))}
    </Select>
  );
}

function CreateEmployee({ leaders, onDone }: { leaders: EmployeeRow[]; onDone: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState, reset, watch, setValue } = useForm<EmployeeInput>({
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
      manager_id: '',
      password: '',
    },
  });
  const err = formState.errors;
  const role = watch('role') ?? 'sales_staff';
  const department = watch('department') ?? '';
  const managerId = watch('manager_id') ?? '';
  const [flags, setFlags] = useState<PermissionSet>(() => defaultPermissions('sales_staff'));

  // A new role (or department) starts from that role's defaults with the ceilings applied; the switches below then adjust them.
  useEffect(() => {
    setFlags(effectivePermissions(role, department, defaultPermissions(role)));
  }, [role, department]);

  // Suggest the manager of the chosen department (only when exactly one fits and nobody is picked yet).
  useEffect(() => {
    if (managerId || role === 'super_admin' || role === 'manager') return;
    const fits = leaders.filter((l) => l.role === 'manager' && sameDepartment(l.department, department));
    if (fits.length === 1) setValue('manager_id', fits[0].id);
  }, [department, role, managerId, leaders, setValue]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>New staff member</CardTitle>
        <p className="text-sm text-muted">Share the starting password in person. Staff can ask their manager or the owner to reset it any time.</p>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-4 sm:grid-cols-3"
          onSubmit={handleSubmit((data) =>
            start(async () => {
              setError(null);
              const res = await createEmployee({ ...data, permissions: flags });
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
            <DepartmentSelect value={department} onChange={(v) => setValue('department', v, { shouldValidate: true })} />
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
          <Field label="Reports to" error={err.manager_id?.message} hint={role === 'super_admin' ? 'The owner has no manager' : undefined}>
            <ManagerSelect value={role === 'super_admin' ? '' : managerId} onChange={(v) => setValue('manager_id', v)} leaders={leaders} />
          </Field>
          <Field label="Starting password" error={err.password?.message} hint="8+ characters with a letter and a number">
            <Input type="text" autoComplete="new-password" {...register('password')} />
          </Field>
          <div className="sm:col-span-3">
            <p className="mb-2 text-sm font-medium">Features</p>
            <PermissionSwitches role={role} department={department} stored={flags} onChange={setFlags} />
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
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
  leaders,
  managerName,
  isSelf,
  selected,
  onSelect,
}: {
  employee: EmployeeRow;
  leaders: EmployeeRow[];
  managerName: string | null;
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
    manager_id: e.manager_id ?? '',
  });
  const [newPassword, setNewPassword] = useState('');
  const serverFlags = JSON.stringify(e.permissions);
  const [flags, setFlags] = useState<unknown>(e.permissions);
  useEffect(() => setFlags(JSON.parse(serverFlags)), [serverFlags]);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, okText: string) =>
    start(async () => {
      const res = await fn();
      setMsg(res.ok ? { tone: 'ok', text: okText } : { tone: 'error', text: res.error ?? 'Failed' });
      router.refresh(); // also after a refusal, so a switch that was turned down snaps back to what is stored
    });

  return (
    <li className={cn('p-3', !e.is_active && 'bg-paper')}>
      <div className="flex items-center gap-3">
        <input type="checkbox" aria-label={`Select ${e.full_name}`} checked={selected} onChange={(ev) => onSelect(ev.target.checked)} className="size-4 shrink-0 accent-[var(--ink)]" />
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <span className="min-w-0 flex-1">
            <span className={cn('block truncate font-semibold', !e.is_active && 'text-muted')}>
              {e.full_name} {isSelf ? <span className="text-xs font-normal text-muted">(you)</span> : null}
            </span>
            <span className="block truncate text-sm text-muted">
              {e.employee_code} · {e.designation ?? 'no designation'}
            </span>
            <span className="block truncate text-xs text-muted">
              {e.department ?? 'No department'}
              {managerName ? ` · reports to ${managerName}` : ''}
            </span>
          </span>
          <Badge className="hidden shrink-0 sm:inline-flex">{ROLE_LABEL[e.role]}</Badge>
          <ChevronDown className={cn('size-4 shrink-0 text-muted transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
        {!isSelf ? (
          <Switch
            checked={e.is_active}
            disabled={pending}
            aria-label={`${e.full_name} is active`}
            onCheckedChange={(on) => run(() => setEmployeeActive(e.id, on), on ? 'Account activated.' : 'Account blocked and signed out.')}
          />
        ) : null}
      </div>

      {open ? (
        <div className="mt-3 flex flex-col gap-4 rounded-md border border-line bg-surface p-3">
          <p className="text-sm text-muted sm:hidden">{ROLE_LABEL[e.role]}</p>
          <div>
            <p className="mb-2 text-sm font-medium">Features</p>
            <PermissionSwitches
              role={e.role}
              department={e.department}
              stored={flags}
              busy={pending}
              onChange={(next) => {
                setFlags(next);
                run(() => setEmployeePermissions(e.id, next), 'Features saved.');
              }}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Full name">
              <Input value={form.full_name} onChange={(ev) => setForm({ ...form, full_name: ev.target.value })} />
            </Field>
            <Field label="Mobile">
              <Input value={form.phone} inputMode="tel" onChange={(ev) => setForm({ ...form, phone: ev.target.value })} />
            </Field>
            <Field label="App role" hint={form.role !== e.role ? 'Saving a new role resets the features to that role’s defaults' : undefined}>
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
              <DepartmentSelect value={form.department} onChange={(v) => setForm({ ...form, department: v })} />
            </Field>
            <Field label="Reports to">
              <ManagerSelect value={form.role === 'super_admin' ? '' : form.manager_id} onChange={(v) => setForm({ ...form, manager_id: v })} leaders={leaders} selfId={e.id} />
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
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="New password" hint="8+ characters with a letter and a number" className="sm:col-span-2">
              <Input type="text" autoComplete="new-password" value={newPassword} onChange={(ev) => setNewPassword(ev.target.value)} />
            </Field>
            <div className="flex items-start sm:items-end">
              <Button
                variant="outline"
                disabled={pending || !newPassword}
                onClick={() =>
                  run(async () => {
                    const r = await resetEmployeePassword(e.id, newPassword);
                    if (r.ok) setNewPassword('');
                    return r;
                  }, 'Password changed. Share it with the staff member in person.')
                }
              >
                <KeyRound /> Set password
              </Button>
            </div>
          </div>

          <CardPreview card={toCard(e)} />
          <div className="flex flex-wrap items-center gap-3">
            {pending ? <Loader2 className="size-4 animate-spin" /> : null}
            {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}
