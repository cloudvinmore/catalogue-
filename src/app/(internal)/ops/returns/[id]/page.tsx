import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { MarkRead } from '@/components/mark-read';
import { DueBadge } from '@/components/ops/due-badge';
import { PageBackLink } from '@/components/page-back-link';
import { requireRole } from '@/lib/auth/session';
import { complaintStamp } from '@/lib/complaints/shared';
import { listReturns } from '@/lib/ops/returns';
import { BUCKET_LABEL } from '@/lib/ops/triage';
import { UUID_RE } from '@/lib/api-utils';
import { TriageForm } from './triage-forms';
import { TicketNo } from '@/components/complaints/ticket-no';

export const metadata: Metadata = { title: 'Return' };
export const dynamic = 'force-dynamic';

const card = 'rounded-card border border-line bg-surface p-4 shadow-contact sm:p-5';

/** One picked-up return: receiving recommends here, the warehouse manager confirms here (047). */
export default async function OpsReturnPage({ params }: { params: Promise<{ id: string }> }) {
  const [profile, { id }] = await Promise.all([requireRole(['super_admin', 'ops_staff']), params]);
  if (!UUID_RE.test(id)) notFound();
  const receives = profile.permissions.ops_receiving;
  const confirms = profile.permissions.ops_warehouse;
  if (!receives && !confirms) redirect('/ops?denied=1');

  const { pending, history } = await listReturns(id);
  const open = pending[0] ?? null;
  const done = open ? null : (history[0] ?? null);
  const row = open ?? done;
  if (!row) notFound();

  const back = confirms && !receives ? { slug: 'warehouse', label: 'Warehouse' } : { slug: 'receiving', label: 'Receiving' };
  const facts: [string, string | null][] = [
    ['Product', row.item],
    ['Code', open?.sku ?? null],
    ['Picked up', open?.picked_up_at ? complaintStamp(open.picked_up_at) : null],
    ['Collected by', open?.collector_name ?? null],
  ];

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 pb-24 lg:pb-10">
      <MarkRead entityId={id} />
      <header className="reveal">
        <PageBackLink href={`/ops/jobs?duty=${back.slug}`} label={back.label} />
        <h1 className="page-title text-balance">{done ? 'Return received' : open?.recommended_bucket ? 'Return to confirm' : 'Return to check in'}</h1>
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted tabular-nums">
          <TicketNo no={row.token_no} />
          {open ? <DueBadge dueAt={open.due_at} now={Date.now()} /> : null}
        </p>
      </header>

      <section aria-labelledby="return-details" className={card}>
        <h2 id="return-details" className="font-display text-xl font-bold tracking-[-0.02em] break-words">
          {row.firm}
        </h2>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          {facts
            .filter((f): f is [string, string] => Boolean(f[1]))
            .map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted">{k}</dt>
                <dd className="min-w-0 font-semibold break-words">{v}</dd>
              </div>
            ))}
        </dl>
      </section>

      {row.recommended_bucket ? (
        <section aria-labelledby="return-recommended" className={card}>
          <h2 id="return-recommended" className="text-sm text-muted">
            Receiving recommended
            {open?.recommended_by_name ? ` (${open.recommended_by_name})` : ''}
          </h2>
          <p className="mt-1 font-semibold">{BUCKET_LABEL[row.recommended_bucket].label}</p>
          {row.recommended_note ? <p className="mt-1 text-sm break-words whitespace-pre-line text-ink-2">{row.recommended_note}</p> : null}
        </section>
      ) : null}

      {done ? (
        <section aria-labelledby="return-confirmed" role="status" className="rounded-field bg-tint p-3.5 text-sm text-ink-2">
          <h2 id="return-confirmed" className="font-semibold text-ink">
            {BUCKET_LABEL[done.confirmed_bucket].label}
          </h2>
          <p className="mt-1">
            Confirmed on {complaintStamp(done.confirmed_at)}
            {done.confirmed_by_name ? ` by ${done.confirmed_by_name}` : ''}.
          </p>
          {done.confirmed_note ? <p className="mt-1 break-words whitespace-pre-line">{done.confirmed_note}</p> : null}
        </section>
      ) : null}

      {open && receives ? <TriageForm key={`recommend-${open.recommended_at}`} complaintId={id} mode="recommend" initial={open.recommended_bucket} initialNote={open.recommended_note} /> : null}
      {open && confirms ? <TriageForm key={`confirm-${open.recommended_at}`} complaintId={id} mode="confirm" initial={open.recommended_bucket} initialNote={null} /> : null}
    </div>
  );
}
