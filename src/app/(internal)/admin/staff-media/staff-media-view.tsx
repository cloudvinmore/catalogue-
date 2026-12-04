'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search, UserSearch } from 'lucide-react';
import { Pills } from '@/components/filter-pills';
import { showFlash } from '@/components/flash';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/form';
import { DEPARTMENTS, sameDepartment } from '@/lib/auth/permissions';
import { cn, upperCaseInput } from '@/lib/utils';
import { Portrait } from './portrait';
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
  show_phone_on_card: boolean;
  avatar_path: string | null;
  id_card_token: string;
  avatarUrl: string | null;
};

const PHOTO_FILTERS = ['All', 'Missing photo', 'Has photo'] as const;
type PhotoFilter = (typeof PHOTO_FILTERS)[number];
const DEPT_FILTERS = ['All', ...DEPARTMENTS] as const;
type DeptFilter = (typeof DEPT_FILTERS)[number];

const hasPhoto = (p: MediaStaff, filter: PhotoFilter) => filter === 'All' || (filter === 'Has photo') === !!p.avatar_path;
const inDept = (p: MediaStaff, dept: DeptFilter) => dept === 'All' || sameDepartment(p.department, dept);

export function StaffMediaView({ staff }: { staff: MediaStaff[] }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [photo, setPhoto] = useState<PhotoFilter>('All');
  const [dept, setDept] = useState<DeptFilter>('All');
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
  const shown = found.filter((p) => hasPhoto(p, photo) && inDept(p, dept)).sort((a, b) => Number(b.is_active) - Number(a.is_active));

  const active = staff.filter((p) => p.is_active);
  const done = active.filter((p) => p.avatar_path).length;
  const photoCounts = Object.fromEntries(PHOTO_FILTERS.map((f) => [f, found.filter((p) => inDept(p, dept) && hasPhoto(p, f)).length]));
  const deptCounts = Object.fromEntries(DEPT_FILTERS.map((d) => [d, found.filter((p) => hasPhoto(p, photo) && inDept(p, d)).length]));
  const person = staff.find((p) => p.id === editing) ?? null;

  return (
    <div className="flex flex-col gap-5 pb-24 lg:pb-10">
      <header className="flex flex-col gap-3">
        <h1 className="page-title">Staff photos &amp; IDs</h1>
        <div className="max-w-md">
          <p className="text-sm text-ink-2">
            <span className="font-semibold tabular-nums text-ink">
              {done} of {active.length}
            </span>{' '}
            active staff have portrait photos
          </p>
          <div role="progressbar" aria-label="Portrait photos added" aria-valuemin={0} aria-valuemax={active.length} aria-valuenow={done} className="mt-2 h-1.5 overflow-hidden rounded-full bg-soft">
            <div className="h-full origin-left rounded-full bg-primary transition-transform duration-300" style={{ transform: `scaleX(${active.length ? done / active.length : 0})` }} />
          </div>
        </div>
      </header>

      <div className="flex flex-col gap-2">
        <div className="relative max-w-xl">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            type="search"
            name="staff-search"
            aria-label="Search by name, staff ID or designation"
            placeholder="Name, Staff ID or designation…"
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
        <Pills label="Photo" value={photo} options={PHOTO_FILTERS} counts={photoCounts} onChange={setPhoto} />
        <Pills label="Department" value={dept} options={DEPT_FILTERS} counts={deptCounts} onChange={setDept} />
      </div>

      {shown.length ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
          {shown.map((p) => (
            <li key={p.id} className="flex">
              <button
                type="button"
                onClick={() => setEditing(p.id)}
                aria-haspopup="dialog"
                className="press flex w-full min-w-0 flex-col items-center gap-2 rounded-2xl border border-line bg-surface px-3 py-4 text-center transition-colors hover:border-line-strong hover:bg-tint"
              >
                <Portrait name={p.full_name} src={p.avatarUrl} className="size-24" />
                <span className="line-clamp-2 text-sm leading-snug font-semibold break-words text-ink">{p.full_name}</span>
                <span translate="no" className="text-xs tabular-nums text-ink-2">
                  {p.employee_code}
                </span>
                {p.designation ? <span className="line-clamp-2 text-xs break-words text-muted">{p.designation}</span> : null}
                <span className="mt-auto flex flex-col items-center gap-1.5 pt-1">
                  {p.department ? <span className="rounded-full bg-tint px-2.5 py-0.5 text-[11px] font-medium text-ink-2">{p.department}</span> : null}
                  <span className={cn('text-xs font-medium', p.avatar_path ? 'text-ok' : 'text-gold-ink')}>
                    {p.avatar_path ? 'Photo ready' : 'No photo'}
                    {p.is_active ? '' : ' (switched off)'}
                  </span>
                </span>
                <span className="sr-only">Edit photo and details</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          icon={<UserSearch aria-hidden />}
          title="Nobody matches these filters"
          actions={
            <Button
              variant="outline"
              onClick={() => {
                setQ('');
                setPhoto('All');
                setDept('All');
              }}
            >
              Clear filters
            </Button>
          }
        />
      )}

      <StaffMediaSheet
        person={person}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          showFlash('Saved');
          router.refresh();
        }}
      />
    </div>
  );
}
