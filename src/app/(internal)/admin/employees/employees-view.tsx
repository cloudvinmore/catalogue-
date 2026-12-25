'use client';

import { useEffect, useId, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Archive, ChevronDown, Download, Loader2, Printer, ScanSearch, Search, SearchCheck, SearchX, UserPlus, X } from 'lucide-react';
import { DeviceInfoLabel } from '@/components/device-info-label';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Field, Input, Select } from '@/components/ui/form';
import { DateInput } from '@/components/ui/date-input';
import { PasswordInput } from '@/components/ui/password-input';
import { PasswordStrengthMeter } from '@/components/ui/password-strength-meter';
import { suggestTemporaryPassword } from '@/lib/auth/password-strength';
import { Switch } from '@/components/ui/switch';
import { CHOICE, CHOICE_OFF } from '@/components/ui/date-range-field';
import { EmptyState } from '@/components/ui/empty-state';
import { FILTER_ON, TRAY } from '@/components/ui/pill-styles';
import { FilterTrigger } from '@/components/list-tools';
import { CardSettings } from '@/components/staff/card-settings';
import { EntityPicker } from '@/components/staff/entity-picker';
import { runSafeAction } from '@/lib/net-action';
import { ENTITY_LIST, entityOf } from '@/lib/entities';
import { CardPreview, printIdCards, toCard } from '@/components/staff/id-card';
import { PermissionSwitches } from '@/components/staff/permission-switches';
import { QrStylePicker } from '@/components/staff/qr-style-picker';
import { ResetPasswordBox } from '@/components/staff/reset-password-box';
import { showFlash } from '@/components/flash';
import { Disclosure } from '@/components/ui/disclosure';
import { Expand } from '@/components/motion/expand';
import { DEFAULT_TEAM_ROLE, DEPARTMENTS, defaultPermissions, effectivePermissions, opsFunctions, sameDepartment, type OpsFunction, type PermissionSet } from '@/lib/auth/permissions';
import { BLOOD_GROUPS, employeeSchema, type EmployeeInput } from '@/lib/validation/employee';
import type { CardQrStyle } from '@/lib/qr/card-qr';
import { cardLink } from '@/lib/qr/id-card';
import { monogram } from '@/lib/qr/monogram';
import { INTERNAL_ROLES, ROLE_LABEL, type EmployeeRow, type InternalRole } from '@/lib/types';
import { buildStickerPdf, downloadBlob, type StickerLayout } from '@/lib/qr/stickers';
import { cn, upperCaseInput } from '@/lib/utils';
import { PageBackLink } from '@/components/page-back-link';
import { staffCount } from '@/lib/auth/staff-count';
import { CardScansHeader } from '@/components/staff/card-scans-sheet';
import type { CardScanSummary } from '@/lib/staff-card-scans-shared';
import { ScreenshotInspector } from '../dealers/screenshot-inspector';
import { TraceRefCode } from '../dealers/trace-ref';
import { RetiredStaff, type RetiredPerson } from './retired-staff';
import { changeEmployeeCode, createEmployee, resetEmployeePassword, resetStaffDevice, setEmployeeActive, renewEmployeeCard, setEmployeeCard, setEmployeePermissions, setStaffDeviceLock, updateEmployee } from './actions';

type CodeType = 'qr-link' | 'qr-code' | 'barcode' | 'card';
type ViewMode = 'By team' | 'All staff' | 'Retired';
type StatusFilter = 'All' | 'Active' | 'Inactive';
type DeptFilter = 'All' | (typeof DEPARTMENTS)[number];
const VIEWS: ViewMode[] = ['By team', 'All staff'];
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
const roleBadge = (e: EmployeeRow) => opsFunctions(e.role, e.department, e.permissions).join(', ') || ROLE_LABEL[e.role];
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
  cardAlertSeen,
  openScans,
  openAdd = false,
}: {
  employees: EmployeeRow[];
  retired: RetiredPerson[];
  currentUserId: string;
  devices: Record<string, StaffDevice> | null;
  scanSummary: CardScanSummary | null;
  cardAlertSeen: boolean;
  /** Home's or Admin's inactive-card warning opens the log at once. */
  openScans: boolean;
  /** Owner's "Add staff" shortcut from Staff photos & IDs opens the Add staff dialog at once. */
  openAdd?: boolean;
}) {
  const [adding, setAdding] = useState<Adding | null>(() => (openAdd ? { mode: 'staff' } : null));
  // The two anti-leak tools, opened from the header's ⋯ menu.
  const [tool, setTool] = useState<'trace' | 'inspect' | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [layout, setLayout] = useState<StickerLayout>('A4_24');
  const [printing, setPrinting] = useState(false);
  const [bulkPrintErr, setBulkPrintErr] = useState<string | null>(null);
  const [codeType, setCodeType] = useState<CodeType>('card');
  const [bulkQrStyle, setBulkQrStyle] = useState<CardQrStyle>('logo');
  const [view, setView] = useState<ViewMode>('By team');
  const [role, setRole] = useState<RoleFilter>('All');
  const [dept, setDept] = useState<DeptFilter>('All');
  const [status, setStatus] = useState<StatusFilter>('All');
  const [entity, setEntity] = useState('All');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  // Checkboxes only while people are being picked for printing.
  const [picking, setPicking] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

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
  // Owner accounts sit in their own section above direct reports (owner-only console).
  const ownerRows = employees.filter((e) => e.role === 'super_admin' && matches(e));
  // Nobody is lost: everyone who is not an owner, not a manager and not on a manager's team.
  const direct = employees.filter((e) => e.role !== 'manager' && e.role !== 'super_admin' && !(e.manager_id && managerIds.has(e.manager_id)) && matches(e));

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
    setBulkPrintErr(null);
    try {
      if (codeType === 'card') {
        await printIdCards(chosen, `indfurn-staff-id-card-${bulkQrStyle}-${new Date().toISOString().slice(0, 10)}.pdf`, { qrStyle: bulkQrStyle });
      } else {
        const blob = await buildStickerPdf(
          chosen.map((e) => ({
            kind: codeType === 'barcode' ? ('barcode' as const) : ('qr' as const),
            qr: codeType === 'qr-link' ? cardLink(e.id_card_token) : e.employee_code!,
            staff: codeType === 'qr-link' ? { organisation: entityOf(e).value, style: bulkQrStyle } : undefined,
            title: e.full_name,
            lines: [e.employee_code!, e.designation ?? ROLE_LABEL[e.role], 'INDFURN staff ID'],
          })),
          layout,
        );
        downloadBlob(blob, `indfurn-staff-id-${codeType}-${codeType === 'qr-link' ? `${bulkQrStyle}-` : ''}${new Date().toISOString().slice(0, 10)}.pdf`);
      }
    } catch (err: unknown) {
      setBulkPrintErr(err instanceof Error ? err.message : 'Unable to generate PDF.');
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
  const stopPicking = () => {
    setPicking(false);
    setSelected(new Set());
  };
  const active = employees.filter((e) => e.is_active);
  const owners = active.filter((e) => e.role === 'super_admin').length;
  const chips = [
    { key: 'role', label: role, on: role !== 'All', clear: () => setRole('All') },
    { key: 'dept', label: dept, on: dept !== 'All', clear: () => setDept('All') },
    { key: 'entity', label: entity, on: entity !== 'All', clear: () => setEntity('All') },
    { key: 'status', label: status === 'Inactive' ? 'Switched off' : status, on: status !== 'All', clear: () => setStatus('All') },
  ].filter((c) => c.on);
  const clearAll = () => {
    for (const c of chips) c.clear();
    setQ('');
  };
  const allVisibleSelected = visible.length > 0 && visible.every((e) => selected.has(e.id));

  const row = (e: EmployeeRow, variant: 'row' | 'own' = 'row') => (
    <EmployeeItem
      key={e.id}
      variant={variant}
      employee={e}
      leaders={leaders}
      managerName={e.manager_id ? (nameOf.get(e.manager_id) ?? null) : null}
      isSelf={e.id === currentUserId}
      picking={picking}
      selected={selected.has(e.id)}
      onSelect={(on) => select(e.id, on)}
      device={devices?.[e.id] ?? null}
    />
  );

  return (
    <div className="flex flex-col gap-4">
      <CardScansHeader
        title="Staff"
        subtitle={`${staffCount(active.length - owners, owners)}${employees.length - active.length ? `, ${employees.length - active.length} switched off` : ''}`}
        summary={scanSummary}
        scopeLabel="Every scan of a staff ID card, and what people tapped."
        alertSeen={cardAlertSeen}
        openOn={openScans ? 'Inactive when scanned' : undefined}
        back={<PageBackLink href="/admin" label="Admin" />}
        primary={
          <Button onClick={() => setAdding({ mode: 'staff' })} className="max-sm:px-4">
            <UserPlus aria-hidden /> Add staff
          </Button>
        }
        menu={[
          { key: 'manager', label: 'Add manager', icon: <UserPlus aria-hidden />, onSelect: () => setAdding({ mode: 'manager' }) },
          { key: 'pick', label: 'Print ID cards or labels', icon: <Printer aria-hidden />, onSelect: () => { setPicking(true); if (view === 'Retired') setView('By team'); } },
          { key: 'trace', label: 'Trace reference code', icon: <SearchCheck aria-hidden />, onSelect: () => setTool('trace') },
          { key: 'inspect', label: 'Inspect screenshot', icon: <ScanSearch aria-hidden />, onSelect: () => setTool('inspect') },
          ...(retired.length ? [{ key: 'old', label: `Old accounts (${retired.length})`, icon: <Archive aria-hidden />, onSelect: () => setView('Retired') }] : []),
        ]}
      />
      <TraceRefCode owner open={tool === 'trace'} onClose={() => setTool(null)} />
      <ScreenshotInspector open={tool === 'inspect'} onClose={() => setTool(null)} />
      {adding ? (
        <CreateEmployee key={adding.mode === 'staff' ? `staff-${adding.manager?.id ?? ''}` : 'manager'} adding={adding} leaders={leaders} onDone={() => setAdding(null)} />
      ) : null}

      {view === 'Retired' ? (
        <section aria-labelledby="old-h" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="old-h" className="text-lg font-semibold">
                Old accounts
              </h2>
              <p className="text-sm text-muted">People whose job is no longer in the app. Nobody here can sign in.</p>
            </div>
            <Button variant="outline" onClick={() => setView('By team')}>
              Back to staff
            </Button>
          </div>
          <RetiredStaff people={retired} />
        </section>
      ) : null}

      <div className={cn('flex flex-col gap-3', view === 'Retired' && 'hidden')}>
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted" aria-hidden />
            <Input type="search" name="staff-search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, staff ID or phone" aria-label="Search staff" className="h-12 rounded-full pr-3 pl-11 text-base" />
          </div>
          <FilterTrigger on={chips.length} onClick={() => setFiltersOpen(true)} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {role !== 'All' || needle ? null : (
            <div role="group" aria-label="View" className={cn('inline-flex', TRAY)}>
              {VIEWS.map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => setView(v)}
                  className={cn('press hit-44 relative h-9 rounded-full px-4 text-sm font-semibold whitespace-nowrap', view === v ? 'bg-surface text-ink shadow-sm ring-1 ring-line-strong/70' : 'text-ink-2 hover:text-ink')}
                >
                  {v}
                </button>
              ))}
            </div>
          )}
          {chips.map((c) => (
            <button key={c.key} type="button" onClick={c.clear} aria-label={`Remove filter ${c.label}`} className={cn('press-sm inline-flex min-h-11 items-center gap-1.5 rounded-full border pr-3 pl-4 text-sm', FILTER_ON)}>
              {c.label} <X className="size-4" aria-hidden />
            </button>
          ))}
          <p aria-live="polite" className="ml-auto text-sm text-muted tabular-nums">
            {chips.length || needle ? `${visible.length} ${visible.length === 1 ? 'person' : 'people'}` : ''}
          </p>
        </div>
      </div>

      <FloatingDialog
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title="Filter staff"
        mobileFullScreen
        focusSelector={null}
        footer={
          <DialogActions>
            {chips.length ? (
              <Button variant="ghost" onClick={() => chips.forEach((c) => c.clear())}>
                Clear filters
              </Button>
            ) : null}
            <Button onClick={() => setFiltersOpen(false)}>
              Show {visible.length} {visible.length === 1 ? 'person' : 'people'}
            </Button>
          </DialogActions>
        }
      >
        <div className="flex flex-col gap-6">
          <FilterGroup legend="Job" value={role} options={ROLE_FILTERS} counts={roleCounts} onChange={setRole} />
          <FilterGroup legend="Department" value={dept} options={DEPT_FILTERS} counts={deptCounts} onChange={setDept} />
          <FilterGroup legend="Company" value={entity} options={ENTITY_FILTERS} counts={entityCounts} onChange={setEntity} />
          <FilterGroup legend="Status" value={status} options={STATUSES} labels={{ Inactive: 'Switched off' }} counts={statusCounts} onChange={setStatus} />
        </div>
      </FloatingDialog>

      {picking && view !== 'Retired' ? (
        <section aria-label="Print ID cards or labels" className="flex flex-col gap-3 rounded-card border border-line-strong bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <p className="text-sm font-semibold">{selected.size ? `${selected.size} selected` : 'Select the people to print'}</p>
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm">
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
              Everyone shown
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="What to print">
              <Select value={codeType} onChange={(e) => setCodeType(e.target.value as CodeType)}>
                <option value="card">ID cards (permanent QR)</option>
                <option value="qr-link">QR labels that open the card (permanent)</option>
                <option value="qr-code">QR labels with the staff ID (NOT permanent if ID changes)</option>
                <option value="barcode">Barcode labels (tied to Staff ID)</option>
              </Select>
            </Field>
            {codeType === 'card' ? null : (
              <Field label="Label size">
                <Select value={layout} onChange={(e) => setLayout(e.target.value as StickerLayout)}>
                  <option value="A4_24">A4, 24 on a sheet</option>
                  <option value="A4_40">A4, 40 on a sheet</option>
                  <option value="T50x50">Label printer, 50 × 50 mm</option>
                  <option value="T50x25">Label printer, 50 × 25 mm</option>
                </Select>
              </Field>
            )}
          </div>
          {codeType === 'card' || codeType === 'qr-link' ? (
            <QrStylePicker value={bulkQrStyle} onChange={setBulkQrStyle} disabled={printing} />
          ) : null}
          {bulkPrintErr ? <Alert tone="error">{bulkPrintErr}</Alert> : null}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={stopPicking}>
              Cancel
            </Button>
            <Button onClick={printQr} disabled={printing || !selected.size}>
              {printing ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />} Download PDF
            </Button>
          </div>
        </section>
      ) : null}

      {view === 'Retired' ? null : flat ? (
        visible.length ? (
          <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">{visible.map((e) => row(e))}</ul>
        ) : (
          <EmptyState icon={<SearchX />} title="No one matches" actions={<Button variant="outline" onClick={clearAll}>Clear search and filters</Button>} />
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
                      <span className="block text-[13px] text-muted">
                        {m.department ?? 'No department'}, {team.length} {team.length === 1 ? 'person' : 'people'}
                        {active < team.length ? `, ${team.length - active} switched off` : ''}
                      </span>
                      {m.is_active ? null : <span className="block text-[13px] text-danger">Switched off</span>}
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
                      <p className="border-t border-line px-4 py-3 text-sm text-muted">{team.length ? 'No team members match the filters.' : 'No team members assigned.'}</p>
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
          {ownerRows.length ? (
            <section className="overflow-hidden rounded-panel border border-line bg-surface">
              <h2 className="border-b border-line px-4 py-3 font-semibold">Owners</h2>
              <ul className="divide-y divide-line">{ownerRows.map((e) => row(e))}</ul>
            </section>
          ) : null}
          {direct.length ? (
            <section className="overflow-hidden rounded-panel border border-line bg-surface">
              <h2 className="border-b border-line px-4 py-3 font-semibold">Reports to you</h2>
              <ul className="divide-y divide-line">{direct.map((e) => row(e))}</ul>
            </section>
          ) : null}
          {!teams.length && !ownerRows.length && !direct.length ? (
            <EmptyState icon={<SearchX />} title="No one matches" actions={<Button variant="outline" onClick={clearAll}>Clear search and filters</Button>} />
          ) : null}
        </div>
      )}
    </div>
  );
}

function FilterGroup<T extends string>({ legend, value, options, labels, counts, onChange }: { legend: string; value: T; options: readonly T[]; labels?: Partial<Record<string, string>>; counts: Record<string, number>; onChange: (v: T) => void }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2.5 text-sm font-semibold text-ink">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options
          .filter((o) => o === 'All' || o === value || counts[o])
          .map((o) => (
            <button key={o} type="button" aria-pressed={value === o} onClick={() => onChange(o)} className={cn(CHOICE, 'gap-1.5', value === o ? FILTER_ON : CHOICE_OFF)}>
              {labels?.[o] ?? o}
              {o === 'All' ? null : <span className="text-muted tabular-nums">{counts[o]}</span>}
            </button>
          ))}
      </div>
    </fieldset>
  );
}

function Face({ person }: { person: EmployeeRow }) {
  return person.avatarUrl ? (
    <img src={person.avatarUrl} alt="" width={48} height={48} loading="lazy" className="size-11 shrink-0 rounded-full object-cover" />
  ) : (
    <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-full bg-tint text-sm font-bold text-ink-2">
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
  const [showInitialPassword, setShowInitialPassword] = useState(false);
  const initialPasswordId = useId();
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
  const initialPassword = watch('password') ?? '';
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
          <Field
            label="Initial password"
            htmlFor={initialPasswordId}
            error={err.password?.message}
            hint={initialPassword ? undefined : '8+ characters with a letter and a number'}
          >
            <div className="flex flex-col">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <PasswordInput
                    id={initialPasswordId}
                    autoComplete="new-password"
                    revealed={showInitialPassword}
                    onRevealedChange={setShowInitialPassword}
                    aria-invalid={Boolean(err.password) || undefined}
                    {...register('password')}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={() => {
                    setValue('password', suggestTemporaryPassword(), { shouldValidate: true, shouldDirty: true });
                    setShowInitialPassword(true);
                    setError(null);
                  }}
                  className="shrink-0 px-3.5"
                >
                  Suggest
                </Button>
              </div>
              <PasswordStrengthMeter value={initialPassword} minLength={8} hideWeakHint={Boolean(err.password)} />
            </div>
          </Field>
          <p className="text-sm text-muted sm:col-span-2">{FIRST_SIGN_IN_NOTE}</p>

          <Disclosure label="ID card details (optional)" forceOpen={Boolean(err.designation || err.doj || err.blood_group || err.emergency_phone)}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Designation" error={err.designation?.message}>
                <Input {...register('designation')} />
              </Field>
              <Field label="Joining date" error={err.doj?.message}>
                <DateInput {...register('doj')} />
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
          <Disclosure label="Customise permissions">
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
  picking,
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
  picking: boolean;
  selected: boolean;
  onSelect: (on: boolean) => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [turningOff, setTurningOff] = useState(false);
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
  const [renamingCode, setRenamingCode] = useState(false);
  const [nextCode, setNextCode] = useState(e.employee_code ?? '');
  const [printErr, setPrintErr] = useState<string | null>(null);
  const [qrStyle, setQrStyle] = useState<CardQrStyle>('logo');
  const serverFlags = JSON.stringify(e.permissions);
  const [flags, setFlags] = useState<unknown>(e.permissions);
  useEffect(() => setFlags(JSON.parse(serverFlags)), [serverFlags]);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, okText: string) =>
    start(async () => {
      const res = await runSafeAction(fn);
      setMsg(res.ok ? { tone: 'ok', text: okText } : { tone: 'error', text: res.error ?? 'Failed' });
      if (res.ok) showFlash(okText);
      router.refresh(); // also after a refusal, so a switch that was turned down snaps back to what is stored
    });

  return (
    <li className={cn('px-4 py-3', !e.is_active && 'bg-paper')}>
      <div className="flex items-center gap-3">
        {picking ? (
          <label className="-mx-2 flex size-11 shrink-0 cursor-pointer items-center justify-center">
            <input type="checkbox" aria-label={`Select ${e.full_name}`} checked={selected} onChange={(ev) => onSelect(ev.target.checked)} className="size-[18px] accent-[var(--ink)]" />
          </label>
        ) : null}
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-3 text-left">
          {variant === 'own' ? (
            <span className="flex min-h-11 flex-1 items-center text-sm font-semibold">The manager’s own account</span>
          ) : (
            <>
              <Face person={e} />
              <span className="min-w-0 flex-1">
                <span className={cn('block text-[15px] leading-snug font-semibold break-words', !e.is_active && 'text-muted')}>
                  {e.full_name} {isSelf ? <span className="text-xs font-normal text-muted">(you)</span> : null}
                </span>
                <span className="mt-0.5 block text-[13px] break-words text-muted">
                  {e.designation ?? roleBadge(e)}, <span translate="no" className="whitespace-nowrap tabular-nums">{e.employee_code}</span>
                </span>
                {managerName ? <span className="block text-[13px] break-words text-muted">Reports to {managerName}</span> : null}
                {e.is_active ? null : <span className="block text-[13px] text-danger">Switched off</span>}
              </span>
              <Badge className="hidden shrink-0 md:inline-flex">{roleBadge(e)}</Badge>
            </>
          )}
          <ChevronDown className={cn('size-4 shrink-0 text-muted transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
      </div>

      <FloatingDialog
        open={turningOff}
        onClose={() => setTurningOff(false)}
        size="sm"
        focusSelector={null}
        title={`Switch off ${e.full_name}?`}
        footer={
          <DialogActions>
            <Button variant="ghost" onClick={() => setTurningOff(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setTurningOff(false);
                run(() => setEmployeeActive(e.id, false), 'Switched off and signed out.');
              }}
            >
              Switch off
            </Button>
          </DialogActions>
        }
      >
        <p className="text-[15px] leading-relaxed">They are signed out and cannot sign in until you switch them on again. Nothing is deleted.</p>
      </FloatingDialog>

      <Expand open={open}>
        <div className="mt-3 flex flex-col gap-4 border-t border-line pt-4 pb-1">
          {isSelf ? null : (
            <div className="flex min-h-11 items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">Active</p>
                <p className="text-[13px] text-muted">{e.is_active ? 'Can sign in' : 'Cannot sign in'}</p>
              </div>
              <Switch
                checked={e.is_active}
                disabled={pending}
                aria-label={`${e.full_name} is active`}
                onCheckedChange={(on) => (on ? run(() => setEmployeeActive(e.id, true), 'Switched on.') : setTurningOff(true))}
              />
            </div>
          )}
          <div>
            <p className="mb-2 text-sm font-medium">Permissions</p>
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
            <Field label="Joining date">
              <DateInput value={form.doj} onChange={(ev) => setForm({ ...form, doj: ev.target.value })} />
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
            <div className="flex flex-wrap items-end gap-2">
              <Button disabled={pending} onClick={() => run(() => updateEmployee({ id: e.id, ...form }), 'Details saved.')}>
                Save details
              </Button>
              <Button variant="outline" size="sm" disabled={pending} onClick={() => { setNextCode(e.employee_code ?? ''); setRenamingCode(true); }}>
                Change Staff ID
              </Button>
            </div>
          </div>

          <FloatingDialog
            open={renamingCode}
            onClose={() => setRenamingCode(false)}
            size="sm"
            busy={pending}
            focusSelector={null}
            title="Change Staff ID"
            note={`${e.full_name} · current ID ${e.employee_code ?? '—'}`}
            footer={
              <DialogActions>
                <Button variant="ghost" disabled={pending} onClick={() => setRenamingCode(false)}>
                  Cancel
                </Button>
                <Button
                  disabled={pending || !nextCode.trim() || nextCode.trim().toUpperCase() === (e.employee_code ?? '').toUpperCase()}
                  onClick={() =>
                    run(async () => {
                      const res = await changeEmployeeCode(e.id, nextCode);
                      if (res.ok) setRenamingCode(false);
                      return res;
                    }, `Staff ID updated to ${nextCode.trim().toUpperCase()}. Their printed QR keeps working unchanged.`)
                  }
                >
                  Save new Staff ID
                </Button>
              </DialogActions>
            }
          >
            <div className="flex flex-col gap-3">
              <p className="text-sm leading-relaxed text-ink-2">
                Updates both their login identity and profile atomically. Their <strong>permanent printed QR keeps working</strong> for public verification and sign-in. (A 1D barcode printed with the old ID will stop matching.)
              </p>
              <Field label="New Staff ID">
                <Input
                  value={nextCode}
                  autoCapitalize="characters"
                  spellCheck={false}
                  onChange={(ev) => setNextCode(ev.target.value.toUpperCase())}
                  className="uppercase tracking-wide tabular-nums"
                />
              </Field>
            </div>
          </FloatingDialog>

          <ResetPasswordBox disabled={pending} isSelf={isSelf} onReset={(pw) => resetEmployeePassword(e.id, pw)} />

          {device ? <DeviceControls employee={e} device={device} isSelf={isSelf} pending={pending} run={run} /> : null}

          <CardSettings photo person={e} save={(change) => setEmployeeCard(e.id, change)} renew={(opts) => renewEmployeeCard(e.id, opts)} />
          <CardPreview card={toCard(e)} qrStyle={qrStyle} onQrStyleChange={setQrStyle} />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setPrintErr(null);
                void printIdCards([e], `indfurn-id-card-${e.employee_code}-${qrStyle}.pdf`, { qrStyle }).catch((err: unknown) =>
                  setPrintErr(err instanceof Error ? err.message : 'Unable to create the card PDF.'),
                );
              }}
            >
              <Printer aria-hidden /> Print this card
            </Button>
            {printErr ? <Alert tone="error">{printErr}</Alert> : null}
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
            ? 'Signs you out and allows a new device to be registered.'
            : `Signs ${e.full_name} out and allows a new device to be registered.`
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
