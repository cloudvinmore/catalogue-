import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Check } from 'lucide-react';
import { ComplaintDetails, type StoredFile } from '@/components/complaints/complaint-details';
import { LiveRefresh } from '@/components/complaints/live-refresh';
import { PhotoGallery } from '@/components/complaints/photo-gallery';
import { PickupQr } from '@/components/complaints/pickup-qr';
import { ResolutionCard } from '@/components/complaints/resolution-card';
import { StageCard } from '@/components/complaints/stage-card';
import { StatusPill } from '@/components/complaints/status-pill';
import { ProgressStepper } from '@/components/complaints/status-timeline';
import { MarkRead } from '@/components/mark-read';
import { PageBackLink } from '@/components/page-back-link';
import { COMPLAINT_BUCKET, complaintStamp, DEALER_COMPLAINT_COLS, dealerStageText, dealerStatusText, decisionTerms, needsPickup, type DealerComplaint } from '@/lib/complaints/shared';
import { dealerProductBriefs } from '@/lib/dealer/catalogue';
import { requireDealerReady } from '@/lib/dealer/context';
import { requireDealerComplaintsOpen } from '@/lib/dealer/features';
import { dealerPickupTokens } from '@/lib/dealer/pickup-tokens';
import { signMediaPaths } from '@/lib/storage-urls';
import { createClient } from '@/lib/supabase/server';
import { TicketNo } from '@/components/complaints/ticket-no';

export const metadata: Metadata = { title: 'Complaint' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function DealerComplaintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await requireDealerReady())) return null;
  await requireDealerComplaintsOpen();
  if (!UUID.test(id)) notFound();
  const supabase = await createClient();
  // Only the dealer-safe columns exist on this table; the inspection lives in a table a dealer cannot read.
  const { data } = await supabase.from('dealer_complaints').select(DEALER_COMPLAINT_COLS).eq('id', id).maybeSingle();
  if (!data) notFound();
  const c = data as unknown as DealerComplaint;
  const awaitingPickup = c.status === 'APPROVED' && needsPickup(c.decision);
  const [products, tokens, urls] = await Promise.all([
    dealerProductBriefs(c.product_id ? [c.product_id] : []),
    awaitingPickup ? dealerPickupTokens() : null,
    // Paths of the row just read through this dealer's session. A shared link, so the 30 s refresh downloads nothing again.
    signMediaPaths(COMPLAINT_BUCKET, [...(c.voice_path ? [c.voice_path] : []), ...c.photos, ...(c.pickup_photo_path ? [c.pickup_photo_path] : [])]),
  ]);
  const product = c.product_id ? products.get(c.product_id) : undefined;
  const file = (path: string | null): StoredFile | null => (path && urls[path] ? { path, url: urls[path] } : null);
  const pickupToken = tokens?.get(c.id) ?? null;
  const pickupPhoto = file(c.pickup_photo_path);
  const stage = dealerStageText(c, Boolean(pickupToken));
  const photoCount = c.photos.length;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      {c.status !== 'CLOSED' ? <LiveRefresh /> : null}
      <MarkRead entityId={c.id} />
      <header className="reveal">
        <PageBackLink href="/dealer/complaints" label="Complaints" />
        <h1 className="page-title break-words lining-nums tabular-nums" translate="no">
          <TicketNo no={c.token_no} />
        </h1>
        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
          <StatusPill status={c.status}>{dealerStatusText(c.status, c)}</StatusPill>
          <p className="text-sm text-muted">Registered {complaintStamp(c.created_at)}</p>
        </div>
      </header>

      <StageCard now={stage.now} next={stage.next} />

      <ProgressStepper status={c.status} decision={c.decision} />

      {pickupToken ? <PickupQr token={pickupToken} tokenNo={c.token_no} /> : null}

      {c.credit_note_ref ? (
        <section aria-labelledby="cmp-credit" className="rounded-card border border-line bg-surface p-4 shadow-contact sm:p-5">
          <h2 id="cmp-credit" className="font-display text-xl font-bold tracking-[-0.02em]">
            {c.status === 'CLOSED' ? 'Credit note issued · Closed' : 'Credit note issued'}
          </h2>
          <p className="mt-1.5 text-sm text-ink-2">
            Credit note no.{' '}
            <span className="font-semibold break-words text-ink tabular-nums" translate="no">
              {c.credit_note_ref}
            </span>
          </p>
        </section>
      ) : null}

      <ResolutionCard status={c.status} decision={c.decision} message={c.dealer_message} terms={decisionTerms(c.service_mode, c.charge_mode)} driver={c.driver_name} vehicle={c.vehicle_no} messageLabel="Message from INDFURN" pickedUpAt={null} collector={null} pickupPhoto={null} />

      {c.picked_up_at ? (
        <section aria-labelledby="cmp-picked" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 shadow-contact sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="cmp-picked" className="font-display text-xl font-bold tracking-[-0.02em]">
              Return pickup
            </h2>
            <StatusPill status="PICKED_UP" className="px-3 py-1.5 text-[13px]">
              Picked up <Check className="size-3.5" aria-hidden />
            </StatusPill>
          </div>
          <p className="text-sm text-ink-2">
            {c.collector_name ? `${c.collector_name} collected it` : 'Collected'} on {complaintStamp(c.picked_up_at)}.
          </p>
          {c.received_at ? <p className="text-sm font-semibold text-ink">Received at warehouse on {complaintStamp(c.received_at)}.</p> : null}
          {pickupPhoto ? <PhotoGallery key={pickupPhoto.path} urls={[pickupPhoto.url]} alt="pickup photo" /> : null}
        </section>
      ) : null}

      <ComplaintDetails
        title="Submitted details"
        item={product?.name ?? c.product_text}
        thumbUrl={product?.thumbUrl ?? null}
        description={c.description}
        voice={file(c.voice_path)}
        photos={c.photos.map(file).filter((f): f is StoredFile => f !== null)}
        summary={
          <>
            <span className="truncate font-semibold text-ink">{product?.name ?? c.product_text ?? 'No product named'}</span>
            <span className="text-xs text-muted">
              {[`${photoCount} ${photoCount === 1 ? 'photo' : 'photos'}`, c.voice_path ? 'voice note' : null, complaintStamp(c.created_at)].filter(Boolean).join(' · ')}
            </span>
          </>
        }
      />
    </div>
  );
}
