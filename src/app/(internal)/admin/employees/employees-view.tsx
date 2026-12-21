'use client';

import { useEffect, useId, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ChevronDown, KeyRound, Loader2, Printer, ScanSearch, Search, SearchCheck, UserPlus } from 'lucide-react';
import { DeviceInfoLabel } from '@/components/device-info-label';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Field, Input, Select } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { Switch } from '@/components/ui/switch';
import { Pills } from '@/components/filter-pills';
import { CardSettings } from '@/components/staff/card-settings';
import { EntityPicker } from '@/components/staff/entity-picker';
import { runSafeAction } from '@/lib/net-action';
import { ENTITY_LIST, entityOf } from '@/lib/entities';
import { CardPreview, printIdCards, toCard } from '@/components/staff/id-card';
import { PermissionSwitches } from '@/components/staff/permission-switches';
import { Disclosure } from '@/components/ui/disclosure';
import { Expand } from '@/components/motion/expand';
import { DEFAULT_TEAM_ROLE, DEPARTMENTS, defaultPermissions, effectivePermissions, opsFunctions, sameDepartment, type OpsFunction, type PermissionSet } from '@/lib/auth/permissions';
import { BLOOD_GROUPS, employeeSchema, type EmployeeInput } from '@/lib/validation/employee';
import { cardLink } from '@/lib/qr/id-card';
import { monogram } from '@/lib/qr/monogram';
import { INTERNAL_ROLES, ROLE_LABEL, type EmployeeRow, type InternalRole } from '@/lib/types';
import { buildStickerPdf, downloadBlob, type StickerLayout } from '@/lib/qr/stickers';
import { cn, upperCaseInput } from '@/lib/utils';
import { PageBackLink } from '@/components/page-back-link';
import { CardScansHeader } from '@/components/staff/card-scans-sheet';
import type { CardScanSummary } from '@/lib/staff-card-scans-shared';
import { ScreenshotInspector } from '../dealers/screenshot-inspector';
import { TraceRefCode } from '../dealers/trace-ref';
import { RetiredStaff, type RetiredPerson } from './retired-staff';
import { createEmployee, resetEmployeePassword, resetStaffDevice, setEmployeeActive, renewEmployeeCard, setEmployeeCard, setEmployeePermissions, setStaffDeviceLock, updateEmployee } from './actions';

type CodeType = 'qr-link' | 'qr-code' | 'barcode' | 'card';
type ViewMode = 'By team' | 'All staff' | 'Retired';
type StatusFilter = 'All' | 'Active' | 'Inactive';
type DeptFilter = 'All' | (typeof DEPARTMENTS)[number];
const VIEWS: ViewMode[] = ['By team', 'All staff', 'Retired'];
const STATUSES: StatusFilter[] = ['All', 'Active', 'Inactive'];
const DEPT_FILTERS: DeptFilter[] = ['All', ...DEPARTMENTS];
const ROLE_FILTERS = ['All', 'Managers', 'Sales', 'Digital Marketing', 'Dispatch', 'Receiving', 'Warehouse', 'Drivers', 'Service', 'Accounts', 'Production', 'Support'] as const;
type RoleFilter = (typeof ROLE_FILTERS)[number];
const ENTITY_FILTERS = ['All', ...ENTITY_LIST.map((e) => e.label)];
/** A pill is either an app role or, inside the Team role, a function (someone with two desk duties is under both). */
const FILTER_MATCH: Record<Exclude<RoleFilter, 'All'>, { role: InternalRole } | { fn: OpsFunction }> = {
  Managers: { role: 'manager' },
  Sales: { role: 'sales_staff' },
  'Digital Marketing': { role: 'marketing_staff' },
  Dispatch: { fn: 'Dispatch' },
  Receiving: { fn: 'Receiving' },
  Warehouse: { fn: 'Warehouse Manager' },
  Drivers: { fn: 'Driver' },
  Service: { fn: 'Service' },
  Accounts: { fn: 'Accounts' },
  Production: { fn: 'Production' },
  Support: { fn: 'Support' },
};

/** What the person's badge reads: their function on the Team, else their role. */
const roleBadge = (e: EmployeeRow) => opsFunctions(e.role, e.department, e.permissions).join(' · ') || ROLE_LABEL[e.role];
const OPS_REPORTS_NOTE = 'Team accounts report to the owner';
const FIRST_SIGN_IN_NOTE = 'They choose their own password when they first sign in.';

/** People a person can report to: managers and the owner. */
const isLeader = (e: EmployeeRow) => e.role === 'manager' || e.role === 'super_admin';

/** What the add form starts from: a new manager, or a staff member (optionally already on a manager's team). */
type Adding = { mode: 'manager' } | { mode: 'staff'; manager?: EmployeeRow };

/** A person's registered device (null uaSummary = none yet) and whether the single-device lock applies to them. */
export type StaffDevice = { uaSummary: string | null; meta: string | null; locked: boolean };

export function EmployeesView({
  employees,
  retired,
  currentUserId,
  devices,
  scanSummary,
}: {
  employees: EmployeeRow[];
  retired: RetiredPerson[];
  currentUserId: string;
  devices: Record<string, StaffDevice> | null;
  scanSummary: CardScanSummary | null;
}) {
  const [adding, setAdding] = useState<Adding | null>(null);
  // The two anti-leak tools, opened from the header's ⋯ menu.
  const [tool, setTool] = useState<'trace' | 'inspect' | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [layout, setLayout] = useState<StickerLayout>('A4_24');
  const [printing, setPrinting] = useState(false);
  const [codeType, setCodeType] = useState<CodeType>('card');
  const [view, setView] = useState<ViewMode>('By team');
  const [role, setRole] = useState<RoleFilter>('All');
  const [dept, setDept] = useState<DeptFilter>('All');
  const [status, setStatus] = useState<StatusFilter>('All');
  const [entity, setEntity] = useState('All');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());

  const leaders = useMemo(() => employees.filter(isLeader), [employees]);
  const managers = useMemo(() => employees.filter((e) => e.role === 'manager'), [employees]);
  const nameOf = useMemo(() => new Map(employees.map((e) => [e.id, e.full_name])), [employees]);

  const needle = q.trim().toLowerCase();
  const digits = needle.replace(/\D/g, '');
  const inRole = (e: EmployeeRow, r: RoleFilter) => {
    if (r === 'All') return true;
    const match = FILTER_MATCH[r];
    return 'role' in match ? e.role === match.role : opsFunctions(e.role, e.department, e.permissions).includes(match.fn);
  };
  const inStatus = (e: EmployeeRow) => status === 'All' || (status === 'Active') === e.is_active;
  const inDept = (e: EmployeeRow, d: string) => d === 'All' || sameDepartment(e.department, d);
  const inEntity = (e: EmployeeRow, label: string) => label === 'All' || entityOf(e).label === label;
  const inSearch = (e: EmployeeRow) =>
    !needle || `${e.full_name} ${e.employee_code} ${e.designation ?? ''}`.toLowerCase().includes(needle) || (digits.length >= 4 && (e.phone ?? '').includes(digits));
  const matches = (e: EmployeeRow) => inRole(e, role) && inDept(e, dept) && inEntity(e, entity) && inStatus(e) && inSearch(e);
  const visible = employees.filter(matches);

  // A role or a search is a hunt for particular people: show them flat, wherever they sit in the hierarchy.
  const flat = view === 'All staff' || role !== 'All' || needle !== '';
  const filtering = dept !== 'All' || entity !== 'All' || status !== 'All';
  const managerIds = new Set(managers.map((m) => m.id));
  const teams = managers
    .map((m) => {
      const team = employees.filter((e) => e.manager_id === m.id);
      return { manager: m, team, shown: filtering ? team.filter(matches) : team };
    })
    .filter((t) => !filtering || matches(t.manager) || t.shown.length > 0);
  // Nobody is lost: everyone who is not a manager and not on a manager's team.
  const direct = employees.filter((e) => e.role !== 'manager' && !(e.manager_id && managerIds.has(e.manager_id)) && matches(e));

  const roleCounts = Object.fromEntries(ROLE_FILTERS.map((r) => [r, employees.filter((e) => inRole(e, r) && inDept(e, dept) && inEntity(e, entity) && inStatus(e) && inSearch(e)).length]));
  const deptCounts = Object.fromEntries(DEPT_FILTERS.map((d) => [d, employees.filter((e) => inRole(e, role) && inDept(e, d) && inEntity(e, entity) && inStatus(e) && inSearch(e)).length]));
  const entityCounts = Object.fromEntries(ENTITY_FILTERS.map((o) => [o, employees.filter((e) => inRole(e, role) && inDept(e, dept) && inEntity(e, o) && inStatus(e) && inSearch(e)).length]));
  const statusCounts: Record<string, number> = { All: 0, Active: 0, Inactive: 0 };
  for (const e of employees) {
    if (!inRole(e, role) || !inDept(e, dept) || !inEntity(e, entity) || !inSearch(e)) continue;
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
            qr: codeType === 'qr-link' ? cardLink(e.id_card_token) : e.employee_code!,
            staff: codeType === 'qr-link' ? { organisation: entityOf(e).value } : undefined,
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

  const select = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const allVisibleSelected = visible.length > 0 && visible.every((e) => selected.has(e.id));

  const row = (e: EmployeeRow, variant: 'row' | 'own' = 'row') => (
    <EmployeeItem
      key={e.id}
      variant={variant}
      employee={e}
      leaders={leaders}
      managerName={e.manager_id ? (nameOf.get(e.manager_id) ?? null) : null}
      isSelf={e.id === currentUserId}
      selected={selected.has(e.id)}
      onSelect={(on) => select(e.id, on)}
      device={devices?.[e.id] ?? null}
    />
  );

  return (
    <div className="flex flex-col gap-4">
      <CardScansHeader
        title="Staff"
        subtitle="Managers, their teams and what each person can use. Staff sign in with their ID card or staff ID and their own password."
        summary={scanSummary}
        scopeLabel="Live scans, contact taps, and revoked ID alerts across all staff."
        back={<PageBackLink href="/admin" label="Admin" />}
        primary={
          <Button onClick={() => setAdding({ mode: 'staff' })} className="max-sm:px-4">
            <UserPlus aria-hidden /> Add staff
          </Button>
        }
        menu={[
          { key: 'manager', label: 'Add manager', icon: <UserPlus aria-hidden />, onSelect: () => setAdding({ mode: 'manager' }) },
          { key: 'trace', label: 'Trace ref code', icon: <SearchCheck aria-hidden />, onSelect: () => setTool('trace') },
          { key: 'inspect', label: 'Inspect screenshot', icon: <ScanSearch aria-hidden />, onSelect: () => setTool('inspect') },
        ]}
      />
      <TraceRefCode owner open={tool === 'trace'} onClose={() => setTool(null)} />
      <ScreenshotInspector open={tool === 'inspect'} onClose={() => setTool(null)} />
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="View" className="inline-flex max-w-full overflow-x-auto rounded-full border border-line bg-tint p-1">
          {VIEWS.map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={cn('press hit-44 h-9 shrink-0 rounded-full px-3 text-sm font-semibold whitespace-nowrap tabular-nums sm:px-4', view === v ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}
            >
              {v === 'Retired' ? `Retired (${retired.length})` : v}
            </button>
          ))}
        </div>
      </div>

      {adding ? (
        <CreateEmployee key={adding.mode === 'staff' ? `staff-${adding.manager?.id ?? ''}` : 'manager'} adding={adding} leaders={leaders} onDone={() => setAdding(null)} />
      ) : null}

      {view === 'Retired' ? <RetiredStaff people={retired} /> : null}

      <div className={cn('flex flex-col gap-2', view === 'Retired' && 'hidden')}>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input type="search" name="staff-search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, staff ID or phone…" aria-label="Search staff" className="pl-10" />
        </div>
        <Pills wrap label="Role" value={role} options={ROLE_FILTERS} counts={roleCounts} onChange={setRole} />
        <Pills wrap label="Department" value={dept} options={DEPT_FILTERS} counts={deptCounts} onChange={setDept} />
        <Pills label="Organisation" value={entity} options={ENTITY_FILTERS} counts={entityCounts} onChange={setEntity} />
        <Pills label="Status" value={status} options={STATUSES} counts={statusCounts} onChange={setStatus} />
      </div>

      <div className={cn('flex flex-wrap items-center justify-between gap-2 text-sm text-muted', view === 'Retired' && 'hidden')}>
        <p aria-live="polite">
          {visible.length} {visible.length === 1 ? 'person' : 'people'}
        </p>
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            className="size-[18px] accent-[var(--ink)]"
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

      {selected.size && view !== 'Retired' ? (
        <div className="grid grid-cols-[1fr_auto] gap-2 rounded-card border border-line bg-surface p-3 sm:flex sm:flex-wrap sm:items-center">
          <Select value={codeType} onChange={(e) => setCodeType(e.target.value as CodeType)} className="col-span-2 w-full sm:w-auto" aria-label="What to print">
            <option value="card">ID card (QR and barcode)</option>
            <option value="qr-link">Verification QR labels</option>
            <option value="qr-code">ID-only QR labels</option>
            <option value="barcode">Staff ID barcode labels</option>
          </Select>
          <Select value={layout} onChange={(e) => setLayout(e.target.value as StickerLayout)} disabled={codeType === 'card'} className="w-full min-w-0 sm:w-auto sm:max-w-64" aria-label="Label format">
            <option value="A4_24">A4 · 24 per sheet</option>
            <option value="A4_40">A4 · 40 per sheet</option>
            <option value="T50x50">Thermal 50 × 50 mm</option>
            <option value="T50x25">Thermal 50 × 25 mm (barcode or ID-only QR)</option>
          </Select>
          <Button variant="outline" onClick={printQr} disabled={printing}>
            {printing ? <Loader2 className="animate-spin" aria-hidden /> : <Printer aria-hidden />} Print ({selected.size})
          </Button>
        </div>
      ) : null}

      {view === 'Retired' ? null : flat ? (
        visible.length ? (
          <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">{visible.map((e) => row(e))}</ul>
        ) : (
          <p className="rounded-panel border border-dashed border-line-strong bg-surface p-8 text-center text-sm text-muted">Nobody matches. Clear a filter or the search.</p>
        )
      ) : (
        <div className="flex flex-col gap-3">
          {teams.map(({ manager: m, team, shown }) => {
            // A department or status filter opens the groups it found people in.
            const isOpen = open.has(m.id) || (filtering && shown.length > 0);
            const active = team.filter((e) => e.is_active).length;
            return (
              <section key={m.id} className="overflow-hidden rounded-panel border border-line bg-surface">
                <h2>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() =>
                      setOpen((prev) => {
                        const next = new Set(prev);
                        if (next.has(m.id)) next.delete(m.id);
                        else next.add(m.id);
                        return next;
                      })
                    }
                    className="flex w-full items-center gap-3 p-4 text-left hover:bg-tint/60"
                  >
                    <Face person={m} />
                    <span className="min-w-0 flex-1">
                      <span translate="no" className={cn('block truncate font-semibold', !m.is_active && 'text-muted')}>
                        {m.full_name}
                      </span>
                      <span className="block truncate text-sm text-muted">{m.employee_code}</span>
                      <span className="mt-1.5 flex flex-wrap gap-1.5">
                        <Badge>{m.department ?? 'No department'}</Badge>
                        <Badge translate="no">{entityOf(m).label}</Badge>
                        {!m.is_active ? <Badge className="border-danger/40 text-danger">Inactive</Badge> : null}
                        <span className="rounded-full bg-tint px-2.5 py-0.5 text-xs font-semibold text-ink tabular-nums">
                          {team.length} staff · {active} active
                        </span>
                      </span>
                    </span>
                    <ChevronDown className={cn('size-5 shrink-0 text-muted transition-transform', isOpen && 'rotate-180')} aria-hidden />
                  </button>
                </h2>
                <Expand open={isOpen}>
                  <div className="border-t border-line">
                    <ul className="divide-y divide-line bg-tint/40">{row(m, 'own')}</ul>
                    {shown.length ? (
                      <ul className="divide-y divide-line border-t border-line" aria-label={`${m.full_name}’s team`}>
                        {shown.map((e) => row(e))}
                      </ul>
                    ) : (
                      <p className="border-t border-line px-4 py-3 text-sm text-muted">{team.length ? 'Nobody in this team matches the filters.' : 'No one reports to this manager yet.'}</p>
                    )}
                    <div className="border-t border-line p-3">
                      <Button
                        variant="outline"
                        className="h-auto min-h-11 whitespace-normal"
                        onClick={() => setAdding({ mode: 'staff', manager: m })}
                      >
                        <UserPlus aria-hidden /> Add staff to {m.full_name.split(/\s+/)[0]}’s team
                      </Button>
                    </div>
                  </div>
                </Expand>
              </section>
            );
          })}
          {direct.length ? (
            <section className="overflow-hidden rounded-panel border border-line bg-surface">
              <h2 className="border-b border-line px-4 py-3 font-semibold">Direct and independent staff</h2>
              <ul className="divide-y divide-line">{direct.map((e) => row(e))}</ul>
            </section>
          ) : null}
          {!teams.length && !direct.length ? (
            <p className="rounded-panel border border-dashed border-line-strong bg-surface p-8 text-center text-sm text-muted">Nobody matches. Clear a filter.</p>
          ) : null}
        </div>
      )}
    </div>
  );
}

function Face({ person }: { person: EmployeeRow }) {
  return person.avatarUrl ? (
    <img src={person.avatarUrl} alt="" width={48} height={48} loading="lazy" className="size-12 shrink-0 rounded-full object-cover" />
  ) : (
    <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-full bg-tint font-display text-base font-bold text-ink-2">
      {monogram(person.full_name)}
    </span>
  );
}

/** Department picker: the listed departments, plus whatever free text the person already has. */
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
        // Switched-off managers are not offered; the one already chosen stays listed, so an edit never moves them silently.
        .filter((l) => l.role === 'manager' && l.id !== selfId && (l.is_active || l.id === value))
        .map((l) => (
          <option key={l.id} value={l.id}>
            {l.full_name} ({l.employee_code}){l.department ? `, ${l.department}` : ''}
            {l.is_active ? '' : ' (inactive)'}
          </option>
        ))}
    </Select>
  );
}

function CreateEmployee({ adding, leaders, onDone }: { adding: Adding; leaders: EmployeeRow[]; onDone: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const isManager = adding.mode === 'manager';
  const lead = adding.mode === 'staff' ? adding.manager : undefined;
  const firstRole: InternalRole = isManager ? 'manager' : lead ? DEFAULT_TEAM_ROLE : 'sales_staff';
  const { register, handleSubmit, formState, watch, setValue } = useForm<EmployeeInput>({
    resolver: zodResolver(employeeSchema),
    defaultValues: {
      employee_code: '',
      full_name: '',
      phone: '',
      designation: '',
      department: lead?.department ?? '',
      organisation: lead ? entityOf(lead).value : 'Indfurn',
      doj: '',
      blood_group: '',
      emergency_phone: '',
      role: firstRole,
      manager_id: lead?.id ?? '',
      password: '',
    },
  });
  const codeField = register('employee_code');
  const err = formState.errors;
  const role = watch('role') ?? firstRole;
  const department = watch('department') ?? '';
  const managerId = watch('manager_id') ?? '';
  const organisation = watch('organisation');
  const [flags, setFlags] = useState<PermissionSet>(() => effectivePermissions(firstRole, lead?.department ?? '', defaultPermissions(firstRole)));
  // Once the owner has chosen who this person reports to ("Direct to Owner" included), it is not suggested again.
  const choseManager = useRef(Boolean(lead));

  // A new role (or department) starts from that role's defaults with the ceilings applied; the switches then adjust them.
  useEffect(() => {
    setFlags(effectivePermissions(role, department, defaultPermissions(role)));
  }, [role, department]);

  // Suggest the manager of the chosen department, only when exactly one fits.
  useEffect(() => {
    if (isManager || choseManager.current || role === 'super_admin' || role === 'ops_staff') return;
    const fits = leaders.filter((l) => l.role === 'manager' && l.is_active && sameDepartment(l.department, department));
    setValue('manager_id', fits.length === 1 ? fits[0].id : '');
  }, [department, role, isManager, leaders, setValue]);

  const title = isManager ? 'Add manager' : lead ? `Add staff to ${lead.full_name.split(/\s+/)[0]}’s team` : 'Add staff';
  const formId = useId();

  return (
    <FloatingDialog
      open
      onClose={onDone}
      title={title}
      size="lg"
      busy={pending}
      focusSelector={null}
      footer={
        <div className="flex flex-col gap-2">
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <DialogActions>
            <Button variant="ghost" onClick={onDone} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" form={formId} disabled={pending}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Create account
            </Button>
          </DialogActions>
        </div>
      }
    >
        <form
          id={formId}
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={handleSubmit((data) =>
            start(async () => {
              setError(null);
              if (isManager && !data.department) return setError('Choose the department this manager runs.');
              const res = await runSafeAction(() => createEmployee({ ...data, manager_id: data.role === 'super_admin' || data.role === 'ops_staff' ? '' : data.manager_id, permissions: flags }));
              if (!res.ok) return setError(res.error);
              onDone();
              router.refresh();
            }),
          )}
        >
          <Field label="Full name" error={err.full_name?.message}>
            <Input {...register('full_name')} autoComplete="off" />
          </Field>
          <EntityPicker value={organisation} onChange={(v) => setValue('organisation', v)} error={err.organisation?.message} />
          <Field label="Staff ID" error={err.employee_code?.message}>
            <Input
              {...codeField}
              onChange={(e) => {
                upperCaseInput(e); // before React Hook Form reads the value
                void codeField.onChange(e);
              }}
              placeholder={`${entityOf({ organisation }).idPrefix}0000`}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              className="tracking-wide uppercase"
            />
          </Field>
          <Field label="Department" error={err.department?.message}>
            <DepartmentSelect value={department} onChange={(v) => setValue('department', v, { shouldValidate: true })} />
          </Field>
          {isManager ? null : (
            <>
              <Field label="Role" error={err.role?.message}>
                <Select {...register('role')}>
                  {INTERNAL_ROLES.filter((r) => r !== 'manager').map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Reports to" error={err.manager_id?.message} hint={role === 'super_admin' ? 'The owner has no manager' : role === 'ops_staff' ? OPS_REPORTS_NOTE : undefined}>
                <ManagerSelect
                  value={role === 'super_admin' || role === 'ops_staff' ? '' : managerId}
                  onChange={(v) => {
                    choseManager.current = true;
                    setValue('manager_id', v);
                  }}
                  leaders={leaders}
                />
              </Field>
            </>
          )}
          <Field label="Phone (optional)" error={err.phone?.message}>
            <Input {...register('phone')} type="tel" inputMode="tel" autoComplete="off" />
          </Field>
          <Field label="Initial password" error={err.password?.message} hint="8+ characters with a letter and a number">
            <PasswordInput autoComplete="new-password" {...register('password')} />
          </Field>
          <p className="text-sm text-muted sm:col-span-2">{FIRST_SIGN_IN_NOTE}</p>

          <Disclosure label="ID card details (optional)" forceOpen={Boolean(err.designation || err.doj || err.blood_group || err.emergency_phone)}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Designation" error={err.designation?.message}>
                <Input {...register('designation')} />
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
                <Input {...register('emergency_phone')} type="tel" inputMode="tel" autoComplete="off" />
              </Field>
            </div>
          </Disclosure>
          <Disclosure label="Customize permissions (defaults applied)">
            <PermissionSwitches role={role} department={department} stored={flags} onChange={setFlags} />
          </Disclosure>
        </form>
    </FloatingDialog>
  );
}

function EmployeeItem({
  employee: e,
  leaders,
  managerName,
  isSelf,
  selected,
  onSelect,
  variant = 'row',
  device,
}: {
  device: StaffDevice | null;
  /** 'own' is the manager's own account inside their team panel: the card above already names them. */
  variant?: 'row' | 'own';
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
      const res = await runSafeAction(fn);
      setMsg(res.ok ? { tone: 'ok', text: okText } : { tone: 'error', text: res.error ?? 'Failed' });
      router.refresh(); // also after a refusal, so a switch that was turned down snaps back to what is stored
    });

  return (
    <li className={cn('p-3', !e.is_active && 'bg-paper')}>
      <div className="flex items-center gap-3">
        <label className="-mx-1.5 flex size-11 shrink-0 cursor-pointer items-center justify-center">
          <input type="checkbox" aria-label={`Select ${e.full_name}`} checked={selected} onChange={(ev) => onSelect(ev.target.checked)} className="size-[18px] accent-[var(--ink)]" />
        </label>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          {variant === 'own' ? <span className="flex min-h-11 flex-1 items-center text-sm font-semibold">Manager’s account: edit, password, ID card</span> : null}
          <span className={cn('min-w-0 flex-1', variant === 'own' && 'hidden')}>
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
            {device ? (
              <span className="mt-1 block">
                {device.uaSummary ? (
                  <DeviceInfoLabel uaSummary={device.uaSummary} meta={[device.meta, device.locked ? null : 'lock off'].filter(Boolean).join(' · ') || null} compact />
                ) : (
                  <span className="text-xs text-muted">
                    No device yet{device.locked ? '' : ' · lock off'}
                  </span>
                )}
              </span>
            ) : null}
            <span className="mt-1 flex flex-wrap gap-1.5 sm:hidden">
              <Badge className="whitespace-normal">{roleBadge(e)}</Badge>
              <Badge translate="no">{entityOf(e).label}</Badge>
              {!e.is_active ? <Badge className="border-danger/40 text-danger">Inactive</Badge> : null}
            </span>
          </span>
          {variant === 'own' ? null : (
            <Badge translate="no" className="hidden shrink-0 sm:inline-flex">
              {entityOf(e).label}
            </Badge>
          )}
          <Badge className={cn('hidden max-w-44 shrink-0 text-center whitespace-normal sm:inline-flex', variant === 'own' && 'sm:hidden')}>{roleBadge(e)}</Badge>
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

      <Expand open={open}>
        <div className="mt-3 flex flex-col gap-4 border-t border-line pt-4 pb-1 sm:pl-11">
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
              <DepartmentSelect value={form.department} onChange={(department) => setForm({ ...form, department })} />
            </Field>
            <Field label="Reports to" hint={form.role === 'ops_staff' ? OPS_REPORTS_NOTE : undefined}>
              <ManagerSelect value={form.role === 'super_admin' || form.role === 'ops_staff' ? '' : form.manager_id} onChange={(v) => setForm({ ...form, manager_id: v })} leaders={leaders} selfId={e.id} />
            </Field>
            <EntityPicker value={form.organisation} code={e.employee_code} onChange={(organisation) => setForm({ ...form, organisation })} />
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
              <Button disabled={pending} onClick={() => run(() => updateEmployee({ id: e.id, ...form }), 'Details saved.')}>
                Save details
              </Button>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="New password" hint={`8+ characters with a letter and a number. ${FIRST_SIGN_IN_NOTE}`} className="sm:col-span-2">
              <PasswordInput autoComplete="new-password" value={newPassword} onChange={(ev) => setNewPassword(ev.target.value)} />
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

          {device ? <DeviceControls employee={e} device={device} isSelf={isSelf} pending={pending} run={run} /> : null}

          <CardSettings photo person={e} save={(change) => setEmployeeCard(e.id, change)} renew={() => renewEmployeeCard(e.id)} />
          <CardPreview card={toCard(e)} />
          <div>
            <Button variant="outline" size="sm" onClick={() => printIdCards([e], `indfurn-id-card-${e.employee_code}.pdf`)}>
              <Printer aria-hidden /> Print this card
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {pending ? <Loader2 className="size-4 animate-spin" /> : null}
            {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
          </div>
        </div>
      </Expand>
    </li>
  );
}

function DeviceControls({
  employee: e,
  device,
  isSelf,
  pending,
  run,
}: {
  employee: EmployeeRow;
  device: StaffDevice;
  isSelf: boolean;
  pending: boolean;
  run: (fn: () => Promise<{ ok: boolean; error?: string }>, okText: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [passkeys, setPasskeys] = useState(false);
  const close = () => {
    setConfirming(false);
    setPasskeys(false);
  };

  return (
    <div className="flex flex-col gap-3 rounded-card bg-tint/60 p-3.5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Registered device</p>
          {device.uaSummary ? (
            <DeviceInfoLabel uaSummary={device.uaSummary} meta={device.meta} className="mt-1" />
          ) : (
            <p className="mt-0.5 text-sm text-ink-2">None yet. Their next sign-in registers the device they use.</p>
          )}
        </div>
        <Button variant="outline" size="sm" className="hit-44" disabled={pending} onClick={() => setConfirming(true)}>
          Reset device lock
        </Button>
      </div>
      <div className="flex min-h-11 items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">Single-device lock</p>
          <p className="text-xs text-muted">Off lets this person sign in on any device.</p>
        </div>
        <Switch
          checked={device.locked}
          disabled={pending}
          aria-label={`Single-device lock for ${e.full_name}`}
          onCheckedChange={(on) => run(() => setStaffDeviceLock(e.id, on), on ? 'Single-device lock on.' : 'Single-device lock off.')}
        />
      </div>

      <FloatingDialog
        open={confirming}
        onClose={close}
        focusSelector={null}
        size="sm"
        title="Reset device lock"
        note={
          isSelf
            ? 'Unbinds your current device and signs you out so you can sign in on a new or reinstalled device.'
            : `Unbinds the current device so ${e.full_name} can sign in on a new or reinstalled device.`
        }
        footer={
          <DialogActions>
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={() => {
                const remove = passkeys;
                close();
                run(() => resetStaffDevice(e.id, remove), remove ? 'Device lock reset and Face ID / fingerprint removed.' : 'Device lock reset.');
              }}
            >
              Reset device lock
            </Button>
          </DialogActions>
        }
      >
        <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
          <input type="checkbox" checked={passkeys} onChange={(ev) => setPasskeys(ev.target.checked)} className="mt-0.5 size-[18px] accent-primary" />
          <span>Also remove Face ID / fingerprint sign-ins (for a lost phone)</span>
        </label>
      </FloatingDialog>
    </div>
  );
}
