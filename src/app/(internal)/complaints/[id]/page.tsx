import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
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
import { complaintStamp, decisionTerms, hasVoucher, staffStatusText, ticketLabel } from '@/lib/complaints/shared';
import { InspectionSummary, InternalCard, OfficeSummary } from './internal-cards';
import { AcknowledgeButton, CloseButton, DecisionPanel, InspectionForm } from './working-panels';

export const metadata: Metadata = { title: 'Complaint' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ComplaintPage({ params }: { params: Promise<{ id: string }> }) {
  const [profile, { id }] = await Promise.all([requirePermission('manage_customers'), params]);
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

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      {/* Opening it reads the alerts about it. */}
      <MarkRead entityId={c.id} />
      <header className="reveal">
        <PageBackLink href="/complaints" label="Complaints" />
        <h1 className="page-title break-words lining-nums tabular-nums" translate="no">
          {ticketLabel(c.token_no)}
        </h1>
        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
          <StatusPill status={c.status}>{staffStatusText(c.status, c)}</StatusPill>
          <p className="text-sm break-words text-muted">
            {c.firm}
            {c.dealer_code ? ` · ${c.dealer_code}` : ''}
          </p>
        </div>
        <p className="mt-1.5 text-xs text-muted">
          {c.registered_by_name ? `Registered for the dealer by ${c.registered_by_name}` : `Registered by ${c.raised_by_name ?? 'the dealer'}`}, {complaintStamp(c.created_at)}
        </p>
        {/* The office's answer once there is one, else what the assessment said. */}
        <ComplaintFlags className="mt-2.5" priority={(c.office ?? c.inspection)?.priority} location={(c.office ?? c.inspection)?.service_location} />
      </header>

      {contact.mobile ? (
        <section aria-label="Dealer contact" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 shadow-contact sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-sm break-words">
              <span className="font-bold">{contact.name ?? 'Dealer'}</span> <span className="text-ink-2 tabular-nums">· {contact.mobile}</span>
            </p>
            {toInspect ? <p className="mt-0.5 text-[13px] text-muted">Call the dealer first, or assess now.</p> : null}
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
      />

      {toInspect ? (
        <InternalCard title="Assessment">
          {c.status === 'REGISTERED' ? <AcknowledgeButton id={c.id} /> : null}
          <InspectionForm id={c.id} />
        </InternalCard>
      ) : c.inspection ? (
        <InternalCard title="Assessment report">
          <InspectionSummary inspection={c.inspection} photos={files(c.inspection.photos)} />
        </InternalCard>
      ) : null}

      {c.office ? (
        <InternalCard title="Office record">
          <OfficeSummary office={c.office} tasks={c.tasks} />
        </InternalCard>
      ) : null}

      {c.status === 'INSPECTED' ? (
        <section aria-labelledby="cmp-decide" className="flex flex-col gap-4 rounded-card border border-line-strong bg-surface p-4 shadow-lift sm:p-5">
          <h2 id="cmp-decide" className="font-display text-xl font-bold tracking-[-0.02em]">
            Approval
          </h2>
          {approver ? <DecisionPanel id={c.id} inspection={c.inspection} /> : <p className="text-sm text-muted">Waiting for the office to approve.</p>}
        </section>
      ) : null}

      {approver && hasVoucher(c.status, c.decision) ? <VoucherButton complaintId={c.id} tokenNo={c.token_no} /> : null}

      {toClose ? <CloseButton id={c.id} /> : null}
    </div>
  );
}
