'use client';

import { useTransition } from 'react';
import { MessageCircle, Phone } from 'lucide-react';
import { ConfirmButton } from '@/components/confirm-button';
import { buttonVariants } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import type { PendingDealerStaff } from '@/lib/dealer/requests';
import { whatsappLink } from '@/lib/money';
import { getQrBaseUrl } from '@/lib/qr/base-url';
import { decideDealerStaff } from './actions';

export type DealerMessage = { tone: 'ok' | 'error'; text: string; /** A WhatsApp message ready to send. */ whatsapp?: string } | null;

/** What to say after a decision: kept by the screen, so it stays when the decided row leaves the list. */
export function DealerNotice({ message }: { message: DealerMessage }) {
  return (
    <div aria-live="polite">
      {message ? (
        <Alert tone={message.tone}>
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0">{message.text}</span>
            {message.whatsapp ? (
              <a href={message.whatsapp} target="_blank" rel="noreferrer" className={buttonVariants({ size: 'sm', variant: 'outline', className: 'hit-44' })}>
                <MessageCircle aria-hidden /> Send WhatsApp
              </a>
            ) : null}
          </span>
        </Alert>
      ) : null}
    </div>
  );
}

/** Approve or reject one team login, each on a second tap. `notify` receives the outcome, with the message for them. */
export function useStaffDecision(notify: (message: DealerMessage) => void) {
  const [busy, start] = useTransition();
  const decide = ({ firm, member }: PendingDealerStaff, decision: 'APPROVE' | 'REJECT') =>
    start(async () => {
      notify(null);
      const res = await decideDealerStaff(member.id, decision).catch(() => ({ ok: false as const, error: 'No connection. Check the network and try again.' }));
      if (!res.ok) return notify({ tone: 'error', text: res.error });
      if (decision === 'REJECT') return notify({ tone: 'ok', text: `${member.name} was rejected.` });
      const text = `Hello ${member.name}, your INDFURN dealer login for ${firm.firm} is approved.\nDealer ID: ${member.code}\nOpen on your registered phone: ${getQrBaseUrl()}/dealer/login`;
      notify({ tone: 'ok', text: `${member.name} is approved.`, ...(member.mobile ? { whatsapp: whatsappLink(member.mobile, text) } : {}) });
    });
  return { busy, decide };
}

function Call({ mobile, label }: { mobile: string; label: string }) {
  return (
    <a href={`tel:+91${mobile}`} aria-label={`Call ${label} on ${mobile}`} className="hit-44 inline-flex items-center gap-1 font-semibold text-primary underline underline-offset-4 tabular-nums">
      <Phone className="size-3.5 shrink-0" aria-hidden /> {mobile}
    </a>
  );
}

/** Team logins waiting for INDFURN: who they are, which firm, and the numbers to ring before approving. */
export function PendingStaffList({ people, busy, decide }: { people: PendingDealerStaff[]; busy: boolean; decide: (person: PendingDealerStaff, decision: 'APPROVE' | 'REJECT') => void }) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
      {people.map((p) => {
        const { firm, member } = p;
        return (
          <li key={member.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
            <div className="min-w-0 flex-1 basis-60">
              <p className="text-sm font-semibold break-words">
                {member.name}{' '}
                <span className="font-normal tabular-nums text-muted" translate="no">
                  {member.code}
                </span>
              </p>
              <p className="text-[13px] break-words text-ink-2">Team login for {firm.firm}</p>
              <dl className="mt-1.5 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 text-[13px]">
                <dt className="text-muted">Their mobile</dt>
                <dd>{member.mobile ? <Call mobile={member.mobile} label={member.name} /> : 'Not recorded'}</dd>
                <dt className="text-muted">Dealer owner</dt>
                <dd className="min-w-0 break-words">
                  {firm.contact_name ?? 'Not recorded'}
                  {firm.mobile ? (
                    <>
                      {' '}
                      <Call mobile={firm.mobile} label={firm.contact_name ?? 'the dealer owner'} />
                    </>
                  ) : null}
                </dd>
              </dl>
            </div>
            <div className="flex gap-2">
              <ConfirmButton size="sm" className="hit-44" disabled={busy} confirmLabel="Tap again to approve" onConfirm={() => decide(p, 'APPROVE')}>
                Approve
              </ConfirmButton>
              <ConfirmButton size="sm" variant="outline" className="hit-44" disabled={busy} confirmLabel="Tap again to reject" onConfirm={() => decide(p, 'REJECT')}>
                Reject
              </ConfirmButton>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
