'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Camera, Clock3 } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ROLE_LABEL, type UserRole } from '@/lib/types';
import { Portrait } from '../admin/staff-media/portrait';
import { StaffMediaSheet } from '../admin/staff-media/staff-media-sheet';
import type { MediaStaff } from '../admin/staff-media/staff-media-view';

/** People with an account and no ID photo. Upload Photo, add the portrait, Confirm & Save or Confirm & Next: they leave the list. */
export function StaffPhotoQueue({ staff }: { staff: MediaStaff[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [completedIds, setCompletedIds] = useState<string[]>([]);

  const remaining = staff.filter((p) => !completedIds.includes(p.id));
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
        <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
          {remaining.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-5">
              <Portrait name={p.full_name} src={null} className="size-12 text-base" />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold break-words">{p.full_name}</span>
                  <Badge className="border-accent/35 bg-accent/[0.08] text-accent-strong">
                    <Clock3 className="size-3" aria-hidden /> Photo Request Pending
                  </Badge>
                </span>
                <span className="block text-xs break-words text-muted">
                  <span translate="no" className="tabular-nums text-ink-2">
                    {p.employee_code}
                  </span>
                  {' · '}
                  {p.designation ? `${p.designation} (${ROLE_LABEL[p.role as UserRole]})` : ROLE_LABEL[p.role as UserRole]}
                  {p.manager_name ? ` · Reports to ${p.manager_name}` : ''}
                </span>
                <span className="block text-xs break-words text-muted">{[p.department, p.organisation, p.phone].filter(Boolean).join(' · ')}</span>
              </span>
              <Button variant="outline" className="w-full sm:w-auto" aria-haspopup="dialog" aria-label={`Upload photo for ${p.full_name}`} onClick={() => setEditing(p.id)}>
                <Camera aria-hidden /> Upload Photo
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-panel border border-line bg-surface px-4 py-6 text-center text-sm text-muted">All pending ID photos have been updated.</p>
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
