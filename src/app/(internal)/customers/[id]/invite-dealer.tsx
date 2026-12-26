'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Store } from 'lucide-react';
import { InviteSheet, type InvitePrefill } from '@/components/dealer/invite-sheet';
import { Button } from '@/components/ui/button';

export type DealerPortalStatus =
  | { kind: 'none' }
  | { kind: 'invited'; /** Already formatted on the server, in IST. */ expires: string }
  | { kind: 'linked'; code: string; status: 'PENDING' | 'ACTIVE' | 'SUSPENDED' };

const DOT = { PENDING: 'bg-gold', ACTIVE: 'bg-ok', SUSPENDED: 'bg-danger' };

/** A B2B customer's place in the dealer portal: invite them, see that an invite is out, or see their dealer account. */
export function DealerPortalCard({ prefill, state, salespeople, defaultSalespersonId }: { prefill: InvitePrefill; state: DealerPortalStatus; /** For the owner and managers only. */ salespeople?: { id: string; name: string }[]; defaultSalespersonId?: string | null }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();

  if (state.kind === 'linked') {
    return (
      <p role="status" className="flex min-h-14 items-center gap-3 rounded-card border border-line bg-surface px-4 py-3 text-sm font-semibold text-ink">
        <span className={`size-2 shrink-0 rounded-full ${DOT[state.status]}`} aria-hidden />
        <span className="min-w-0 break-words tabular-nums">
          {state.status === 'PENDING' ? 'Partner portal · Pending approval' : `Partner portal · ${state.code} · ${state.status === 'ACTIVE' ? 'Active' : 'Suspended'}`}
        </span>
      </p>
    );
  }

  return (
    <section aria-label="Partner portal" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 sm:max-md:flex-row sm:max-md:items-center sm:max-md:justify-between xl:flex-row xl:items-center xl:justify-between">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-ink">Partner portal</p>
        <p className="mt-0.5 text-[13px] text-muted tabular-nums">{state.kind === 'invited' ? `Invitation sent · expires at ${state.expires}` : 'Not invited'}</p>
      </div>
      <Button variant="outline" className="w-full sm:max-md:w-auto xl:w-auto" onClick={() => setOpen(true)}>
        <Store aria-hidden /> {state.kind === 'invited' ? 'Send new invitation' : 'Invite to partner portal'}
      </Button>
      <InviteSheet
        open={open}
        onClose={() => {
          setOpen(false);
          // Only now: the code is shown once, inside the sheet. This brings in "Invite sent" and a newly saved firm name.
          router.refresh();
        }}
        prefill={prefill}
        salespeople={salespeople}
        defaultSalespersonId={defaultSalespersonId}
      />
    </section>
  );
}
