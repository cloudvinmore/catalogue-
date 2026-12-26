'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { refreshPendingCounts } from '@/components/pending-count';
import Link from '@/components/app-link';
import { CheckCheck } from 'lucide-react';
import { ConfirmButton } from '@/components/confirm-button';
import { Button, buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { RequestFacts } from '@/components/dealer/request-facts';
import type { DealerRequests } from '@/lib/dealer/requests';
import type { DealerRecord } from '@/lib/dealer/shared';
import type { ActionResult } from '@/lib/utils';
import { decideDealer, decideSeatRequest } from '../admin/dealers/actions';
import { ApproveDealerDialog } from '../admin/dealers/dealers-view';
import { DealerNotice, PendingStaffList, firmApproved, useStaffDecision, type DealerMessage } from '../admin/dealers/staff-approval';
import { formatMobile } from '@/lib/customer-shared';
import { formatHumanDay, istDay } from '@/lib/ist-date';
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
  const nameOf = (id: string | null) => salespeople.find((x) => x.id === id)?.name;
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

  const manage = (
    <Link href="/admin/dealers" className={buttonVariants({ variant: 'outline' })}>
      Manage all dealers
    </Link>
  );

  return (
    <div className="flex flex-col gap-4">
      <DealerNotice message={msg} />

      {staff.length ? (
        <section aria-labelledby="team-h" className="flex flex-col gap-2">
          <h2 id="team-h" className="text-[15px] font-semibold">
            Team logins to approve ({staff.length})
          </h2>
          <PendingStaffList people={staff} busy={team.busy} decide={team.decide} />
        </section>
      ) : null}

      {approvals.length || seats.length ? (
        <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
          {approvals.map((d) => (
            <li key={`new-${d.id}`} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <Firm dealer={d} salesperson={nameOf(d.salesperson_id)} facts>
                Registered {formatHumanDay(istDay(new Date(d.created_at))).replace(/^[TY]/, (c) => c.toLowerCase())}
              </Firm>
              <div className="flex shrink-0 gap-2 max-sm:[&>button]:flex-1">
                <Button disabled={busy} onClick={() => setApproving((prev) => ({ dealer: d, open: true, n: (prev?.n ?? 0) + 1 }))}>
                  Approve
                </Button>
                <ConfirmButton variant="outline" disabled={busy} confirmLabel="Confirm rejection" onConfirm={() => run(() => decideDealer({ approve: false, orgId: d.id }), `${d.firm} was rejected.`, `new-${d.id}`)}>
                  Reject
                </ConfirmButton>
              </div>
            </li>
          ))}
          {seats.map((d) => (
            <li key={`seats-${d.id}`} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <Firm dealer={d} salesperson={nameOf(d.salesperson_id)}>
                Asks for <span className="font-semibold tabular-nums">{d.seats_requested}</span> team logins, has <span className="tabular-nums">{d.max_sub_users}</span>
              </Firm>
              <div className="flex shrink-0 gap-2 max-sm:[&>button]:flex-1">
                <Button disabled={busy} onClick={() => run(() => decideSeatRequest(d.id, true), `${d.firm} now has ${d.seats_requested} team logins.`, `seats-${d.id}`)}>
                  Allow
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => run(() => decideSeatRequest(d.id, false), `Request from ${d.firm} declined.`, `seats-${d.id}`)}>
                  Decline
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : staff.length ? null : (
        <EmptyState icon={<CheckCheck />} title="No dealer is waiting" actions={manage}>
          New registrations, team logins and requests for more seats appear here.
        </EmptyState>
      )}

      {approvals.length || seats.length || staff.length ? <div className="self-start">{manage}</div> : null}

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

function Firm({ dealer: d, salesperson, facts = false, children }: { dealer: DealerRecord; salesperson?: string; /** A new registration: show what there is to check. */ facts?: boolean; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[15px] font-semibold break-words">{d.firm}</p>
      <p className="text-sm break-words text-ink-2">
        {d.contact_name}
        {d.mobile ? (
          <a href={`tel:+91${d.mobile}`} className="hit-44 relative ml-2 font-medium text-primary underline underline-offset-4 tabular-nums">
            {formatMobile(d.mobile)}
          </a>
        ) : null}
      </p>
      <p className="mt-0.5 text-[13px] text-muted">
        {children}
        {salesperson ? `, with ${salesperson}` : ', no salesperson yet'}
      </p>
      {facts ? <RequestFacts city={d.city} gstin={d.gstin} address={d.address} brands={d.allowed_brands} /> : null}
    </div>
  );
}
