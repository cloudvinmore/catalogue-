'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { refreshPendingCounts } from '@/components/pending-count';
import Link from '@/components/app-link';
import { CheckCheck } from 'lucide-react';
import { ConfirmButton } from '@/components/confirm-button';
import { Button, buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import type { DealerRequests } from '@/lib/dealer/requests';
import type { DealerRecord } from '@/lib/dealer/shared';
import type { ActionResult } from '@/lib/utils';
import { decideDealer, decideSeatRequest } from '../admin/dealers/actions';
import { ApproveDealerDialog } from '../admin/dealers/dealers-view';
import { DealerNotice, PendingStaffList, firmApproved, useStaffDecision, type DealerMessage } from '../admin/dealers/staff-approval';
import { OFFLINE_ERROR } from '@/lib/net-action';

const OFFLINE = { ok: false as const, error: OFFLINE_ERROR };

/** Dealer registrations, team logins and seat requests, decided right here. Everything else about a firm is on /admin/dealers. */
export function DealerQueue({ requests, isOwner }: { requests: DealerRequests; isOwner: boolean }) {
  const router = useRouter();
  const [msg, setMsg] = useState<DealerMessage>(null);
  const team = useStaffDecision(setMsg);
  // Decided rows leave the queue at once; the refreshed page then agrees.
  const [decided, setDecided] = useState<ReadonlySet<string>>(() => new Set());
  const { salespeople } = requests;
  const approvals = requests.approvals.filter((d) => !decided.has(`new-${d.id}`));
  const seats = requests.seats.filter((d) => !decided.has(`seats-${d.id}`));
  const staff = team.open(requests.staff);
  const settled = (key?: string) => {
    if (key) setDecided((prev) => new Set(prev).add(key));
    refreshPendingCounts();
    router.refresh();
  };
  // The firm stays mounted while the dialog fades out; `n` gives each opening a fresh form.
  const [approving, setApproving] = useState<{ dealer: DealerRecord; open: boolean; n: number } | null>(null);
  const [busy, start] = useTransition();

  const run = (action: () => Promise<ActionResult>, done: string, key?: string) =>
    start(async () => {
      setMsg(null);
      const res = await action().catch(() => OFFLINE);
      setMsg(res.ok ? { tone: 'ok', text: done } : { tone: 'error', text: res.error });
      if (res.ok) settled(key);
    });

  return (
    <div className="flex flex-col gap-4">
      <DealerNotice message={msg} />

      {staff.length ? (
        <section aria-labelledby="team-h" className="flex flex-col gap-2">
          <h3 id="team-h" className="micro text-muted">
            Team logins to approve ({staff.length})
          </h3>
          <PendingStaffList people={staff} busy={team.busy} decide={team.decide} />
        </section>
      ) : null}

      {approvals.length || seats.length ? (
        <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
          {approvals.map((d) => (
            <li key={`new-${d.id}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
              <Firm dealer={d}>New registration</Firm>
              <div className="flex gap-2">
                <Button size="sm" className="hit-44" disabled={busy} onClick={() => setApproving((prev) => ({ dealer: d, open: true, n: (prev?.n ?? 0) + 1 }))}>
                  Approve
                </Button>
                <ConfirmButton size="sm" variant="outline" className="hit-44" disabled={busy} confirmLabel="Confirm rejection" onConfirm={() => run(() => decideDealer({ approve: false, orgId: d.id }), `${d.firm} was rejected.`, `new-${d.id}`)}>
                  Reject
                </ConfirmButton>
              </div>
            </li>
          ))}
          {seats.map((d) => (
            <li key={`seats-${d.id}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
              <Firm dealer={d}>
                Asks for <span className="font-semibold tabular-nums">{d.seats_requested}</span> team logins, has <span className="tabular-nums">{d.max_sub_users}</span>
              </Firm>
              <div className="flex gap-2">
                <Button size="sm" className="hit-44" disabled={busy} onClick={() => run(() => decideSeatRequest(d.id, true), `${d.firm} now has ${d.seats_requested} team logins.`, `seats-${d.id}`)}>
                  Allow
                </Button>
                <Button size="sm" variant="outline" className="hit-44" disabled={busy} onClick={() => run(() => decideSeatRequest(d.id, false), `Request from ${d.firm} declined.`, `seats-${d.id}`)}>
                  Decline
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : staff.length ? null : (
        <EmptyState icon={<CheckCheck />} title="No dealer is waiting">
          New registrations, team logins and requests for more seats appear here.
        </EmptyState>
      )}

      <Link href="/admin/dealers" className={buttonVariants({ variant: 'outline', className: 'self-start' })}>
        Manage all dealers
      </Link>

      {approving ? (
        <ApproveDealerDialog
          key={approving.n}
          open={approving.open}
          dealer={approving.dealer}
          salespeople={salespeople}
          isOwner={isOwner}
          onClose={() => setApproving({ ...approving, open: false })}
          onDone={() => {
            setMsg(firmApproved(approving.dealer));
            setApproving({ ...approving, open: false });
            settled(`new-${approving.dealer.id}`);
          }}
        />
      ) : null}
    </div>
  );
}

function Firm({ dealer: d, children }: { dealer: DealerRecord; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-sm font-semibold break-words">{d.firm}</p>
      <p className="text-xs break-words text-muted">
        <span className="tabular-nums" translate="no">
          {d.dealer_code}
        </span>
        {[d.contact_name, d.mobile].filter(Boolean).map((v) => `, ${v}`)}
      </p>
      <p className="mt-0.5 text-[13px] text-ink-2">{children}</p>
    </div>
  );
}
