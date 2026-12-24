'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Inbox, Loader2 } from 'lucide-react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Textarea } from '@/components/ui/form';
import type { DecisionInput } from '@/lib/mcp/key-input';
import { SCOPE_LABEL, type McpScope } from '@/lib/mcp/scopes';
import { runSafeAction } from '@/lib/net-action';
import { decideRequest } from './actions';

export type AccessRequest = {
  id: string;
  name: string;
  role: string;
  scope: McpScope;
  note: string | null;
  status: 'pending' | 'approved' | 'declined' | 'claimed' | 'revoked';
  /** Indian date and time, made on the server. */
  sent: string;
  decided: string | null;
  decisionNote: string | null;
  /** Whether the person's role and switches allow it today. */
  allowed: boolean;
};

const PAST: Record<AccessRequest['status'], string> = { pending: 'Waiting', approved: 'Approved', declined: 'Declined', claimed: 'Activated', revoked: 'Ended' };

export function RequestsTab({ requests }: { requests: AccessRequest[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [working, setWorking] = useState<string | null>(null);
  const [declining, setDeclining] = useState<AccessRequest | null>(null);
  const [withdrawing, setWithdrawing] = useState<AccessRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const waiting = requests.filter((r) => r.status === 'pending');
  const approved = requests.filter((r) => r.status === 'approved');
  const past = requests.filter((r) => r.status !== 'pending' && r.status !== 'approved');

  const decide = (r: AccessRequest, decision: DecisionInput['decision'], note = '') => {
    setError(null);
    setWorking(r.id);
    start(async () => {
      const res = await runSafeAction(() => decideRequest({ id: r.id, decision, note }));
      if (!res.ok) setError(res.error);
      setDeclining(null);
      setWorking(null);
      router.refresh();
    });
  };

  return (
    <>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <section aria-labelledby="waiting-requests" className="flex flex-col gap-2">
        <h2 id="waiting-requests" className="micro px-1 text-muted">
          Waiting for you
        </h2>
        {waiting.length ? (
          <List>
            {waiting.map((r) => (
              <Row key={r.id} item={r} when={`Sent ${r.sent}`}>
                {r.allowed ? null : <p className="mt-2 text-[13px] font-medium text-pretty text-gold-ink">This person’s role or switches no longer allow this access. Decline it.</p>}
                <div className="mt-3 flex gap-2">
                  <Button disabled={pending || !r.allowed} onClick={() => decide(r, 'approved')} aria-label={`Approve ${r.name}`} className="max-sm:flex-1">
                    {working === r.id && !declining ? <Loader2 className="animate-spin" aria-hidden /> : null} Approve
                  </Button>
                  <Button variant="outline" disabled={pending} onClick={() => setDeclining(r)} aria-label={`Decline ${r.name}`} className="max-sm:flex-1">
                    Decline
                  </Button>
                </div>
              </Row>
            ))}
          </List>
        ) : (
          <EmptyState icon={<Inbox />} title="No requests waiting">
            Managers send a request from their Settings page.
          </EmptyState>
        )}
      </section>

      {approved.length ? (
        <section aria-labelledby="approved-requests" className="flex flex-col gap-2">
          <h2 id="approved-requests" className="micro px-1 text-muted">
            Approved, key not opened yet
          </h2>
          <List>
            {approved.map((r) => (
              <Row key={r.id} item={r} when={`Approved ${r.decided ?? r.sent}`}>
                <Button variant="outline" disabled={pending} onClick={() => setWithdrawing(r)} aria-label={`Take back access for ${r.name}`} className="mt-3 text-danger">
                  Take back
                </Button>
              </Row>
            ))}
          </List>
        </section>
      ) : null}

      {past.length ? (
        <section aria-labelledby="past-requests" className="flex flex-col gap-2">
          <h2 id="past-requests" className="micro px-1 text-muted">
            Earlier
          </h2>
          <List>
            {past.map((r) => (
              <Row key={r.id} item={r} when={`${PAST[r.status]} · decided ${r.decided ?? r.sent}`} />
            ))}
          </List>
        </section>
      ) : null}

      {declining ? <DeclineDialog item={declining} busy={pending} onClose={() => setDeclining(null)} onDecline={(note) => decide(declining, 'declined', note)} /> : null}
      <ConfirmDialog
        open={withdrawing !== null}
        onClose={() => setWithdrawing(null)}
        onConfirm={() => {
          if (withdrawing) decide(withdrawing, 'revoked');
          setWithdrawing(null);
        }}
        title="Take back this access?"
        confirmLabel="Take back"
      >
        <p>
          <span className="font-semibold break-words text-ink">{withdrawing?.name}</span> can no longer open a key, and ChatGPT stops if they already connected it. They can send a new request.
        </p>
      </ConfirmDialog>
    </>
  );
}

const List = ({ children }: { children: React.ReactNode }) => (
  <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface shadow-contact">{children}</ul>
);

function Row({ item: r, when, children }: { item: AccessRequest; when: string; children?: React.ReactNode }) {
  return (
    <li className="px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
        <div className="min-w-0">
          <h3 className="text-[15px] leading-snug font-semibold break-words text-ink">{r.name}</h3>
          <p className="text-[13px] text-pretty text-muted">{r.role}</p>
        </div>
        <Badge>{SCOPE_LABEL[r.scope]}</Badge>
      </div>
      {r.note ? <p className="mt-2 text-sm break-words text-pretty text-ink-2">{r.note}</p> : null}
      {r.decisionNote ? <p className="mt-1 text-[13px] break-words text-pretty text-muted">Your note: {r.decisionNote}</p> : null}
      <p className="mt-2 text-[13px] text-muted">{when}</p>
      {children}
    </li>
  );
}

function DeclineDialog({ item, busy, onClose, onDecline }: { item: AccessRequest; busy: boolean; onClose: () => void; onDecline: (note: string) => void }) {
  const formId = useId();
  return (
    <FloatingDialog
      open
      onClose={onClose}
      title="Decline request?"
      size="sm"
      busy={busy}
      focusSelector={null}
      footer={
        <DialogActions>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Back
          </Button>
          <Button type="submit" form={formId} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Decline
          </Button>
        </DialogActions>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          onDecline(String(new FormData(e.currentTarget).get('note') ?? ''));
        }}
      >
        <Field label="Reason (optional)" hint={`${item.name} will see it.`}>
          <Textarea name="note" maxLength={300} rows={3} />
        </Field>
      </form>
    </FloatingDialog>
  );
}
