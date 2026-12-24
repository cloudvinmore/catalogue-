'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Camera } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { Button } from '@/components/ui/button';
import { Disclosure } from '@/components/ui/disclosure';
import { ROLE_LABEL, type UserRole } from '@/lib/types';
import { Portrait } from '../admin/staff-media/portrait';
import { StaffMediaSheet } from '../admin/staff-media/staff-media-sheet';
import type { MediaStaff } from '../admin/staff-media/staff-media-view';

/** People with an account and no ID photo. Once a photo is saved they leave the list. */
export function StaffPhotoQueue({ staff, teamIds }: { staff: MediaStaff[]; /** A manager's own people come first, everyone else folded below. */ teamIds?: string[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [completedIds, setCompletedIds] = useState<string[]>([]);

  const remaining = staff.filter((p) => !completedIds.includes(p.id));
  const mine = teamIds ? remaining.filter((p) => teamIds.includes(p.id)) : remaining;
  const others = teamIds ? remaining.filter((p) => !teamIds.includes(p.id)) : [];
  const activePerson = remaining.find((p) => p.id === editing) ?? null;
  const hasNext = editing ? remaining.some((p) => p.id !== editing) : false;

  function completeSaved(mode: 'save' | 'next') {
    if (!editing) return;
    const savedId = editing;
    const savedIndex = remaining.findIndex((p) => p.id === savedId);
    const savedPerson = savedIndex >= 0 ? remaining[savedIndex] : staff.find((p) => p.id === savedId);
    const nextRemaining = remaining.filter((p) => p.id !== savedId);
    setCompletedIds((prev) => (prev.includes(savedId) ? prev : [...prev, savedId]));
    showFlash(savedPerson ? `Photo updated for ${savedPerson.full_name}` : 'Photo updated');
    refreshPendingCounts();
    router.refresh();
    if (mode === 'next' && nextRemaining.length > 0) {
      const nextPerson = nextRemaining[savedIndex] ?? nextRemaining[0];
      setEditing(nextPerson ? nextPerson.id : null);
    } else {
      setEditing(null);
    }
  }

  return (
    <>
      {remaining.length ? (
        <div className="flex flex-col gap-4">
          {teamIds ? (
            <section aria-labelledby="your-team-h" className="flex flex-col gap-2">
              <h2 id="your-team-h" className="text-[15px] font-semibold">
                Your team ({mine.length})
              </h2>
              {mine.length ? <PeopleList people={mine} onAdd={setEditing} /> : <p className="text-sm text-muted">Everyone on your team has a photo.</p>}
            </section>
          ) : (
            <PeopleList people={mine} onAdd={setEditing} />
          )}
          {others.length ? (
            <Disclosure label={`Other departments (${others.length})`}>
              <PeopleList people={others} onAdd={setEditing} />
            </Disclosure>
          ) : null}
        </div>
      ) : (
        <p className="rounded-panel border border-line bg-surface px-4 py-6 text-center text-sm text-muted">All ID photos are complete.</p>
      )}
      <StaffMediaSheet
        confirm
        person={activePerson}
        hasNext={hasNext}
        onClose={() => setEditing(null)}
        onSaved={() => completeSaved('save')}
        onSavedAndNext={() => completeSaved('next')}
      />
    </>
  );
}

function PeopleList({ people, onAdd }: { people: MediaStaff[]; onAdd: (id: string) => void }) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
      {people.map((p) => (
        <li key={p.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
          <Portrait name={p.full_name} src={null} className="size-11 text-sm" />
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] leading-snug font-semibold break-words">{p.full_name}</span>
            <span className="block text-[13px] break-words text-muted">
              <span translate="no" className="tabular-nums">
                {p.employee_code}
              </span>
              {`, ${p.designation || ROLE_LABEL[p.role as UserRole]}`}
            </span>
            {p.manager_name ? <span className="block text-[13px] break-words text-muted">Reports to {p.manager_name}</span> : null}
          </span>
          {/* The camera alone on a phone, so the name keeps the row. */}
          <Button variant="outline" className="shrink-0 px-3.5 max-sm:size-11 max-sm:px-0" aria-haspopup="dialog" aria-label={`Add photo for ${p.full_name}`} onClick={() => onAdd(p.id)}>
            <Camera aria-hidden /> <span className="max-sm:sr-only">Add photo</span>
          </Button>
        </li>
      ))}
    </ul>
  );
}
