'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Camera, Download, Printer, Search, UserPlus, UserSearch, X } from 'lucide-react';
import { Pills } from '@/components/filter-pills';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input, Select } from '@/components/ui/form';
import { DEPARTMENTS, sameDepartment } from '@/lib/auth/permissions';
import { ENTITY_LIST, entityOf } from '@/lib/entities';
import type { CardPrintPerson } from '@/lib/staff-cards-shared';
import { upperCaseInput } from '@/lib/utils';
import { NewRequestSheet, type ManagerOption } from './new-request-sheet';
import { PortraitFrame } from './portrait';
import { PrintExportDialog } from './print-export-dialog';
import { StaffMediaSheet } from './staff-media-sheet';

/** Exactly what list_staff_for_media returns, plus the signed portrait address. */
export type MediaStaff = {
  id: string;
  employee_code: string;
  full_name: string;
  designation: string | null;
  department: string | null;
  organisation: string | null;
  role: string;
  is_active: boolean;
  phone: string | null;
  /** Set instead of `phone` for someone who may not see it: its last four digits, or '' when none is stored. */
  phoneEnds?: string;
  show_phone_on_card: boolean;
  avatar_path: string | null;
  id_card_token: string;
  avatarUrl: string | null;
  manager_name?: string | null;
};

const PHOTO_FILTERS = ['Missing', 'Has photo', 'All'] as const;
type PhotoFilter = (typeof PHOTO_FILTERS)[number];
type DeptFilter = 'All' | (typeof DEPARTMENTS)[number];
const COMPANY_FILTERS = ['All', ...ENTITY_LIST.map((e) => e.label)] as const;
type CompanyFilter = (typeof COMPANY_FILTERS)[number];

const hasPhoto = (p: MediaStaff, filter: PhotoFilter) => filter === 'All' || (filter === 'Has photo') === !!p.avatar_path;
const inDept = (p: MediaStaff, dept: DeptFilter) => dept === 'All' || sameDepartment(p.department, dept);
const inCompany = (p: MediaStaff, company: CompanyFilter) => company === 'All' || entityOf(p).label === company;

export function StaffMediaView({
  tabs,
  staff,
  printStaff = [],
  managers,
  canRequest,
}: {
  tabs: React.ReactNode;
  staff: MediaStaff[];
  printStaff?: CardPrintPerson[];
  managers: ManagerOption[];
  canRequest: boolean;
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState('');
  const [photo, setPhoto] = useState<PhotoFilter>(() => (staff.some((p) => p.is_active && !p.avatar_path) ? 'Missing' : 'All'));
  const [dept, setDept] = useState<DeptFilter>('All');
  const [company, setCompany] = useState<CompanyFilter>('All');
  const [activeOnly, setActiveOnly] = useState(false);
  const [picking, setPicking] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [exportOpen, setExportOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  // Signed portrait links last an hour; a studio tab left open longer asks for fresh ones when it is looked at again.
  useEffect(() => {
    let loaded = Date.now();
    const onShow = () => {
      if (document.visibilityState !== 'visible' || Date.now() - loaded < 50 * 60_000) return;
      loaded = Date.now();
      router.refresh();
    };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, [router]);

  const needle = q.trim().toLowerCase();
  const found = useMemo(
    () => staff.filter((p) => !needle || `${p.full_name} ${p.employee_code} ${p.designation ?? ''}`.toLowerCase().includes(needle)),
    [staff, needle],
  );
  // People still working first; those switched off do not need photographing.
  const shown = found
    .filter((p) => hasPhoto(p, photo) && inDept(p, dept) && inCompany(p, company) && (!activeOnly || p.is_active))
    .sort((a, b) => Number(b.is_active) - Number(a.is_active));

  const active = staff.filter((p) => p.is_active);
  const done = active.filter((p) => p.avatar_path).length;
  const photoCounts = Object.fromEntries(
    PHOTO_FILTERS.map((f) => [f, found.filter((p) => inDept(p, dept) && inCompany(p, company) && (!activeOnly || p.is_active) && hasPhoto(p, f)).length]),
  );
  const companyCounts = Object.fromEntries(
    COMPANY_FILTERS.map((c) => [c, found.filter((p) => inDept(p, dept) && hasPhoto(p, photo) && (!activeOnly || p.is_active) && inCompany(p, c)).length]),
  );
  const person = staff.find((p) => p.id === editing) ?? null;

  const printById = useMemo(() => new Map(printStaff.map((p) => [p.id, p])), [printStaff]);
  const selectedPrintPeople = useMemo(
    () =>
      staff
        .filter((p) => selected.has(p.id))
        .map((p) => printById.get(p.id))
        .filter((p): p is CardPrintPerson => !!p),
    [staff, selected, printById],
  );
  const allShownSelected = shown.length > 0 && shown.every((p) => selected.has(p.id));
  const toggleSelected = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const startPrintMode = () => {
    setPicking(true);
    setActiveOnly(true);
    setPhoto('All');
  };
  const stopPrintMode = () => {
    setPicking(false);
    setSelected(new Set());
    setActiveOnly(false);
  };

  return (
    <div className="flex flex-col gap-5 pb-24 lg:pb-10">
      <header className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="page-title">Staff photos &amp; IDs</h1>
          <div className="flex flex-wrap items-center gap-2">
            {printStaff.length ? (
              picking ? (
                <Button variant="outline" onClick={stopPrintMode}>
                  <X aria-hidden /> Exit print mode
                </Button>
              ) : (
                <Button variant="outline" onClick={startPrintMode}>
                  <Printer aria-hidden /> Print / Export IDs
                </Button>
              )
            ) : null}
            {canRequest ? (
              <Button onClick={() => setAdding(true)} aria-haspopup="dialog">
                <UserPlus aria-hidden /> New staff request
              </Button>
            ) : null}
          </div>
        </div>
        <p className="text-sm text-muted tabular-nums">
          {active.length === done ? `All ${done} active staff have a photo` : `${active.length - done} of ${active.length} active staff need a photo`}
        </p>
      </header>
      {tabs}

      <div className="flex flex-col gap-3">
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_15rem]">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            type="search"
            name="staff-search"
            aria-label="Search by name, staff ID or designation"
            placeholder="Name, Staff ID or job"
            autoComplete="off"
            spellCheck={false}
            className="pl-9"
            value={q}
            onChange={(e) => {
              // A typed Staff ID (letters then digits) reads as it is printed on the card.
              if (/^[a-z]{2,4}-?\d/i.test(e.target.value)) upperCaseInput(e);
              setQ(e.target.value);
            }}
          />
        </div>
        <Select aria-label="Department" value={dept} onChange={(e) => setDept(e.target.value as DeptFilter)}>
          <option value="All">All departments</option>
          {DEPARTMENTS.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </Select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Pills label="Company" value={company} options={COMPANY_FILTERS} counts={companyCounts} onChange={setCompany} />
          <Pills label="Photo" value={photo} options={PHOTO_FILTERS} counts={photoCounts} onChange={setPhoto} />
          <label className="ml-auto inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-full border border-line bg-surface px-3.5 text-sm text-ink">
            <input
              type="checkbox"
              checked={activeOnly}
              onChange={(e) => setActiveOnly(e.target.checked)}
              className="size-4 accent-primary"
            />
            <span>Active only</span>
          </label>
        </div>
      </div>

      {picking ? (
        <section
          aria-label="Bulk PVC print selection"
          className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line-strong bg-surface p-3.5 shadow-contact"
        >
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 font-semibold text-ink">
              <input
                type="checkbox"
                checked={allShownSelected}
                onChange={(e) =>
                  setSelected((prev) => {
                    const next = new Set(prev);
                    for (const p of shown) {
                      if (e.target.checked) next.add(p.id);
                      else next.delete(p.id);
                    }
                    return next;
                  })
                }
                className="size-4 accent-primary"
              />
              Select all shown ({shown.length})
            </label>
            <span className="text-muted tabular-nums">
              {selected.size} selected
              {selectedPrintPeople.filter((p) => !p.avatarUrl).length
                ? ` · ${selectedPrintPeople.filter((p) => !p.avatarUrl).length} missing photo`
                : ''}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())} disabled={!selected.size}>
              Clear
            </Button>
            <Button onClick={() => setExportOpen(true)} disabled={!selectedPrintPeople.length}>
              <Download aria-hidden /> Export {selectedPrintPeople.length ? `${selectedPrintPeople.length} ` : ''}ID{selectedPrintPeople.length === 1 ? '' : 's'}
            </Button>
          </div>
        </section>
      ) : null}

      {shown.length ? (
        <ul className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-4 lg:grid-cols-4 xl:grid-cols-6">
          {shown.map((p, i) => {
            const isPicked = selected.has(p.id);
            return (
              <li key={p.id} className="stagger-in flex" style={{ '--i': Math.min(i, 12) } as React.CSSProperties}>
                <button
                  type="button"
                  onClick={() => (picking ? toggleSelected(p.id) : setEditing(p.id))}
                  aria-haspopup={picking ? undefined : 'dialog'}
                  aria-pressed={picking ? isPicked : undefined}
                  className="press group flex w-full min-w-0 flex-col gap-2.5 text-left"
                >
                  <span className="relative block">
                    <PortraitFrame name={p.full_name} src={p.avatarUrl} dim={!p.is_active}>
                      {p.avatar_path || picking ? null : (
                        <span className="absolute inset-x-2 bottom-2 inline-flex h-10 items-center justify-center gap-1.5 rounded-full border border-line-strong bg-surface text-[13px] font-semibold text-ink transition-colors group-hover:border-primary/50">
                          <Camera className="size-4" aria-hidden /> Add photo
                        </span>
                      )}
                    </PortraitFrame>
                    {picking ? (
                      <span
                        aria-hidden
                        className={`glass absolute top-2 right-2 flex size-7 items-center justify-center rounded-full border-2 text-xs font-bold ${
                          isPicked ? 'border-primary bg-primary text-on-primary' : 'border-line-strong bg-surface text-transparent'
                        }`}
                      >
                        ✓
                      </span>
                    ) : null}
                    {!p.is_active ? <span className="glass absolute top-2 left-2 rounded-full px-2.5 py-1 text-xs leading-none font-semibold text-ink">Switched off</span> : null}
                  </span>
                  <span className="flex min-w-0 flex-col gap-0.5 px-0.5">
                    <span className="truncate text-sm font-semibold text-ink transition-colors group-hover:text-primary">{p.full_name}</span>
                    <span className="truncate text-[13px] text-muted">{p.designation ?? 'No job title'}</span>
                    <span translate="no" className="text-[13px] text-muted tabular-nums">
                      {p.employee_code}
                    </span>
                  </span>
                  <span className="sr-only">{picking ? `Select ${p.full_name} for print export` : 'Edit photo and details'}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState
          icon={<UserSearch aria-hidden />}
          title={photo === 'Missing' && !needle && dept === 'All' && company === 'All' ? 'Everyone has a photo' : 'No one matches'}
          actions={
            <Button
              variant="outline"
              onClick={() => {
                setQ('');
                setPhoto('All');
                setDept('All');
                setCompany('All');
                setActiveOnly(false);
              }}
            >
              Show everyone
            </Button>
          }
        />
      )}

      <NewRequestSheet
        open={adding}
        managers={managers}
        onClose={() => setAdding(false)}
        onSent={() => {
          setAdding(false);
          showFlash('Sent for approval');
          refreshPendingCounts();
          router.refresh();
        }}
      />

      <StaffMediaSheet
        person={person}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          showFlash('Saved');
          refreshPendingCounts();
          router.refresh();
        }}
      />

      <PrintExportDialog
        open={exportOpen}
        people={selectedPrintPeople}
        onClose={() => setExportOpen(false)}
        onDone={(msg) => {
          setExportOpen(false);
          showFlash(msg);
        }}
      />
    </div>
  );
}
