'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Camera } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { Button } from '@/components/ui/button';
import { ROLE_LABEL, type UserRole } from '@/lib/types';
import { Portrait } from '../admin/staff-media/portrait';
import { StaffMediaSheet } from '../admin/staff-media/staff-media-sheet';
import type { MediaStaff } from '../admin/staff-media/staff-media-view';

/** People with an account and no ID photo. Upload ID Photo, add the portrait, Confirm Photo: they leave the list. */
export function StaffPhotoQueue({ staff }: { staff: MediaStaff[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <>
      <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
        {staff.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-5">
            <Portrait name={p.full_name} src={null} className="size-12 text-base" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold break-words">{p.full_name}</span>
              <span className="block text-xs break-words text-muted">
                <span translate="no" className="tabular-nums text-ink-2">
                  {p.employee_code}
                </span>
                {' · '}
                {p.designation ? `${p.designation} (${ROLE_LABEL[p.role as UserRole]})` : ROLE_LABEL[p.role as UserRole]}
              </span>
              <span className="block text-xs break-words text-muted">{[p.department, p.organisation, p.phone].filter(Boolean).join(' · ')}</span>
            </span>
            <Button variant="outline" className="w-full sm:w-auto" aria-haspopup="dialog" aria-label={`Upload ID photo for ${p.full_name}`} onClick={() => setEditing(p.id)}>
              <Camera aria-hidden /> Upload ID Photo
            </Button>
          </li>
        ))}
      </ul>
      <StaffMediaSheet
        confirm
        person={staff.find((p) => p.id === editing) ?? null}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          showFlash('Photo added');
          refreshPendingCounts();
          router.refresh();
        }}
      />
    </>
  );
}
