import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Clock } from 'lucide-react';
import { ComplaintDetails, type StoredFile } from '@/components/complaints/complaint-details';
import { ComplaintFlags } from '@/components/complaints/complaint-flags';
import { ContactButtons } from '@/components/complaints/contact-buttons';
import { ResolutionCard } from '@/components/complaints/resolution-card';
import { StatusPill } from '@/components/complaints/status-pill';
import { ProgressStepper } from '@/components/complaints/status-timeline';
import { VoucherButton } from '@/components/complaints/voucher-button';
import { MarkRead } from '@/components/mark-read';
import { PageBackLink } from '@/components/page-back-link';
import { canApproveDealers } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { complaintProductThumbs, getComplaintInternal } from '@/lib/complaints/internal';
import { listComplaintQueue } from '@/lib/complaints/queue';
import { complaintStamp, DECISION_LABEL, decisionTerms, dutyName, hasVoucher, nowWith, openOwnerTasks, RECOMMENDATION_LABEL, complaintStatusText, TASK_LABEL } from '@/lib/complaints/shared';
import { InspectionSummary, InternalCard, OfficeSummary } from './internal-cards';
import { AssessmentPanel, CloseButton, DecisionPanel } from './working-panels';
import { TicketNo } from '@/components/complaints/ticket-no';

export const metadata: Metadata = { title: 'Complaint' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ComplaintPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ assess?: string }> }) {
  const [profile, { id }, { assess }] = await Promise.all([requirePermission('manage_customers'), params, searchParams]);
  if (!UUID.test(id)) notFound();
  const [c, queue] = await Promise.all([getComplaintInternal(id), listComplaintQueue('all', id)]);
  if (!c) notFound();
  const contact = { name: queue?.[0]?.contact_name ?? null, mobile: queue?.[0]?.contact_mobile ?? c.firm_mobile, staffName: profile.full_name };
  const thumbs = await complaintProductThumbs(c.product_id ? [c.product_id] : []);
  const approver = canApproveDealers(profile);
  const toInspect = c.status === 'REGISTERED' || c.status === 'AWAITING_INSPECTION';
  const toClose = approver && c.closable;
  const file = (path: string | null): StoredFile | null => (path && c.urls[path] ? { path, url: c.urls[path] } : null);
  const files = (paths: string[]) => paths.map(file).filter((f): f is StoredFile => f !== null);
  // Before a check it is the firm's salesperson's move, or a manager's when the firm has none.
  const holder = toInspect ? (queue?.[0]?.mine ? 'you' : queue?.[0]?.unassigned ? 'a manager' : null) : null;
  const now = holder ?? nowWith({ status: c.status, inspectorName: c.inspection?.inspector_name, tasks: c.tasks });
  const waiting = openOwnerTasks(c.tasks);
  const showWaiting = approver && !c.closable && c.status !== 'CLOSED' && c.status !== 'REJECTED' && c.status !== 'INSPECTED' && !toInspect;
  const handover = c.tasks.some((t) => (t.kind === 'PICKUP' || t.kind === 'REPLACEMENT_DELIVERY' || t.kind === 'SPARE_DELIVERY') && t.status !== 'CANCELLED');
  const firstLine = (c.description ?? '').split('\n')[0].trim();
  const cut = firstLine.length > 80 ? `${firstLine.slice(0, 79).trimEnd()}…` : firstLine;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const openTasks = c.tasks.filter((t) => t.status === 'OPEN').length;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      {/* Opening it reads the alerts about it. */}
      <MarkRead entityId={c.id} />
      <header>
        <PageBackLink href="/complaints" label="Complaints" />
        <h1 className="page-title figures-title break-words" translate="no">
          <TicketNo no={c.token_no} />
        </h1>
        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
          <StatusPill status={c.status}>{complaintStatusText(c.status, c)}</StatusPill>
          <p className="text-sm break-words text-muted">
            {c.firm}
            {c.dealer_code ? `, ${c.dealer_code}` : ''}
          </p>
        </div>
        <p className="mt-1.5 text-xs text-muted">
          {c.registered_by_name ? `Registered for the dealer by ${c.registered_by_name}` : `Registered by ${c.raised_by_name ?? 'the dealer'}`}, {complaintStamp(c.created_at)}
        </p>
        {/* The office's answer once there is one, else what the assessment said. */}
        <ComplaintFlags className="mt-2.5" priority={(c.office ?? c.inspection)?.priority} />
        {now ? (
          <p className="mt-2.5 text-sm text-ink-2">
            Now with: <span className="font-semibold text-ink">{now}</span>
          </p>
        ) : null}
      </header>

      {contact.mobile ? (
        <section aria-label="Dealer contact" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 shadow-contact sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-sm break-words">
              <span className="font-bold">{contact.name ?? 'Dealer'}</span> <span className="ml-1.5 text-ink-2 tabular-nums">{contact.mobile}</span>
            </p>
            {toInspect ? <p className="mt-0.5 text-[13px] text-muted">Call the dealer, then check the product.</p> : null}
          </div>
          <div className="flex gap-2 sm:w-64 sm:shrink-0">
            <ContactButtons contact={contact} tokenNo={c.token_no} />
          </div>
        </section>
      ) : null}

      <ProgressStepper status={c.status} decision={c.decision} />

      {c.credit_note_ref ? (
        <p className="rounded-field bg-tint p-3.5 text-sm text-ink-2">
          Credit note no. <span className="font-semibold break-words text-ink tabular-nums" translate="no">{c.credit_note_ref}</span>
        </p>
      ) : null}

      <ResolutionCard
        status={c.status}
        decision={c.decision}
        message={c.dealer_message}
        terms={decisionTerms(c.service_mode, c.charge_mode)}
        driver={c.driver_name}
        vehicle={c.vehicle_no}
        messageLabel="Message to the dealer"
        pickedUpAt={c.picked_up_at}
        collector={c.collector_name}
        pickupPhoto={file(c.pickup_photo_path)}
      />

      <ComplaintDetails
        title="Reported by the dealer"
        item={c.product_name ?? c.product_text}
        itemNote={c.product_sku}
        thumbUrl={c.product_id ? (thumbs[c.product_id] ?? null) : null}
        description={c.description}
        voice={file(c.voice_path)}
        photos={files(c.photos)}
        summary={
          <>
            <span className="truncate font-semibold text-ink">{c.product_name ?? c.product_text ?? 'No product chosen'}</span>
            {cut ? <span className="line-clamp-1">{cut}</span> : null}
            <span className="text-xs text-muted">
              {[plural(c.photos.length, 'photo'), c.voice_path ? 'voice note' : null, complaintStamp(c.created_at)].filter(Boolean).join(', ')}
            </span>
          </>
        }
      />

      {toInspect ? (
        <InternalCard title="Check the product" pill={c.status !== 'REGISTERED'}>
          <AssessmentPanel id={c.id} status={c.status as 'REGISTERED' | 'AWAITING_INSPECTION'} defaultOpen={assess === '1'} />
        </InternalCard>
      ) : c.inspection ? (
        <InternalCard
          title="What the check found"
          summary={
            <>
              <span className="font-semibold text-ink">
                {RECOMMENDATION_LABEL[c.inspection.recommendation]}
                {c.inspection.priority === 'HIGH' ? ', high priority' : ''}
              </span>
              <span className="text-xs text-muted">
                {[c.inspection.inspector_name ?? 'Checked by staff', complaintStamp(c.inspection.created_at), plural(c.inspection.photos.length, 'photo')].join(', ')}
              </span>
            </>
          }
        >
          <InspectionSummary inspection={c.inspection} photos={files(c.inspection.photos)} />
        </InternalCard>
      ) : null}

      {c.office ? (
        <InternalCard
          title="Management record"
          summary={
            <>
              <span className="font-semibold text-ink">{c.decision ? DECISION_LABEL[c.decision] : c.status === 'REJECTED' ? 'Not approved' : 'Decided'}</span>
              <span className="text-xs text-muted">
                {[`${c.office.decided_by_name ? `${c.office.decided_by_name}, ` : ''}${complaintStamp(c.office.decided_at)}`, openTasks ? `${plural(openTasks, 'Operations task')} open` : null].filter(Boolean).join(', ')}
              </span>
            </>
          }
        >
          <OfficeSummary office={c.office} tasks={c.tasks} />
        </InternalCard>
      ) : null}

      {c.status === 'INSPECTED' ? (
        <section aria-labelledby="cmp-decide" className="flex flex-col gap-4 rounded-card border border-line-strong bg-surface p-4 shadow-lift sm:p-5">
          <h2 id="cmp-decide" className="text-xl font-bold tracking-[-0.02em]">
            Your decision
          </h2>
          {approver ? <DecisionPanel id={c.id} inspection={c.inspection} /> : <p className="text-sm text-muted">Waiting for a manager to approve.</p>}
        </section>
      ) : null}

      {approver && hasVoucher(c.status, c.decision) && handover ? <VoucherButton complaintId={c.id} tokenNo={c.token_no} quiet /> : null}

      {showWaiting ? (
        <div role="status" className="flex items-start gap-3 rounded-field bg-tint p-3.5 text-sm text-ink-2">
          <Clock className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
          <div className="flex min-w-0 flex-col gap-1">
            {waiting.length ? (
              waiting.map((t) => (
                <p key={t.duty + t.kind}>
                  Awaiting <span className="font-semibold text-ink">{dutyName(t.duty)}</span> to complete <span className="font-semibold text-ink">{TASK_LABEL[t.kind] ?? t.kind}</span> before closure.
                </p>
              ))
            ) : (
              <p>Awaiting Operations before closure.</p>
            )}
          </div>
        </div>
      ) : null}

      {toClose ? <CloseButton id={c.id} /> : null}
    </div>
  );
}
