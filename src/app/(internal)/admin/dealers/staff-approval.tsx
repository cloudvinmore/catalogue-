'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { MessageCircle, Phone } from 'lucide-react';
import { ConfirmButton } from '@/components/confirm-button';
import { CopyButton } from '@/components/copy-button';
import { refreshPendingCounts } from '@/components/pending-count';
import { buttonVariants } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { telHref } from '@/lib/complaints/shared';
import { approvalMessage } from '@/lib/dealer/messages';
import type { PendingDealerStaff } from '@/lib/dealer/requests';
import type { DealerRecord } from '@/lib/dealer/shared';
import { whatsappLink } from '@/lib/money';
import { getQrBaseUrl } from '@/lib/qr/base-url';
import { decideDealerStaff } from './actions';
import { formatDealerPhone } from './dealer-format';
import { OFFLINE_ERROR } from '@/lib/net-action';

export type DealerMessage = {
  tone: 'ok' | 'error';
  text: string;
  /** Who was just approved: shown with a copy button, so it is never retyped. */
  partnerId?: string;
  /** A WhatsApp message ready to send. */
  whatsapp?: string;
} | null;

const signInLink = () => `${getQrBaseUrl()}/dealer/login`;

/** What to say once a firm is approved, with the welcome message for the dealer. */
export function firmApproved(dealer: Pick<DealerRecord, 'firm' | 'contact_name' | 'mobile' | 'dealer_code'>): DealerMessage {
  const message = approvalMessage({ name: dealer.contact_name, firm: dealer.firm, partnerId: dealer.dealer_code, link: signInLink() });
  return { tone: 'ok', text: `${dealer.firm} is approved.`, partnerId: dealer.dealer_code, ...(dealer.mobile ? { whatsapp: whatsappLink(dealer.mobile, message) } : {}) };
}

/** What to say after a decision: kept by the screen, so it stays when the decided row leaves the list. */
export function DealerNotice({ message }: { message: DealerMessage }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (message) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [message]);
  return (
    <div ref={ref} aria-live="polite" className="scroll-mt-24">
      {message ? (
        <Alert tone={message.tone}>
          <span className="flex flex-col gap-3">
            <span className="min-w-0">{message.text}</span>
            {message.partnerId || message.whatsapp ? (
              <span className="flex flex-wrap items-center gap-2">
                {message.partnerId ? (
                  <>
                    <span className="mr-1 text-ink">
                      Partner ID{' '}
                      <strong className="text-lg font-bold tabular-nums select-all" translate="no">
                        {message.partnerId}
                      </strong>
                    </span>
                    <CopyButton key={message.partnerId} text={message.partnerId} label="Copy" aria-label={`Copy Partner ID ${message.partnerId}`} />
                  </>
                ) : null}
                {message.whatsapp ? (
                  <a href={message.whatsapp} target="_blank" rel="noreferrer" className={buttonVariants()}>
                    <MessageCircle aria-hidden /> Send on WhatsApp
                  </a>
                ) : null}
              </span>
            ) : null}
          </span>
        </Alert>
      ) : null}
    </div>
  );
}

/** Approve or reject one team login, each on a second tap. `notify` receives the outcome, with the message for them. */
export function useStaffDecision(notify: (message: DealerMessage) => void) {
  const router = useRouter();
  const [busy, start] = useTransition();
  // Decided logins leave the list at once; the refreshed page then agrees.
  const [decided, setDecided] = useState<ReadonlySet<string>>(() => new Set());
  const decide = ({ firm, member }: PendingDealerStaff, decision: 'APPROVE' | 'REJECT') =>
    start(async () => {
      notify(null);
      const res = await decideDealerStaff(member.id, decision).catch(() => ({ ok: false as const, error: OFFLINE_ERROR }));
      if (!res.ok) return notify({ tone: 'error', text: res.error });
      setDecided((prev) => new Set(prev).add(member.id));
      refreshPendingCounts();
      router.refresh();
      if (decision === 'REJECT') return notify({ tone: 'ok', text: `${member.name} was rejected.` });
      const message = approvalMessage({ name: member.name, firm: firm.firm, partnerId: member.code, link: signInLink(), team: true });
      notify({ tone: 'ok', text: `${member.name} is approved.`, partnerId: member.code, ...(member.mobile ? { whatsapp: whatsappLink(member.mobile, message) } : {}) });
    });
  const open = (people: PendingDealerStaff[]) => people.filter((p) => !decided.has(p.member.id));
  return { busy, decide, open };
}

function Call({ mobile, label }: { mobile: string; label: string }) {
  const formatted = formatDealerPhone(mobile) ?? mobile;
  return (
    <a href={telHref(mobile)} aria-label={`Call ${label} on ${formatted}`} className="hit-44 inline-flex items-center gap-1 font-semibold text-primary underline underline-offset-4 tabular-nums">
      <Phone className="size-3.5 shrink-0" aria-hidden /> {formatted}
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
              <ConfirmButton size="sm" className="hit-44" disabled={busy} confirmLabel="Confirm approval" onConfirm={() => decide(p, 'APPROVE')}>
                Approve
              </ConfirmButton>
              <ConfirmButton size="sm" variant="outline" className="hit-44" disabled={busy} confirmLabel="Confirm rejection" onConfirm={() => decide(p, 'REJECT')}>
                Reject
              </ConfirmButton>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
