import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { VoicePlayer } from '@/components/voice-recorder';
import { canApproveDealers } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { getComplaintInternal } from '@/lib/complaints/internal';
import { DECISION_LABEL, RECOMMENDATION_LABEL, STAFF_STATUS_TEXT } from '@/lib/complaints/shared';
import { AcknowledgeButton, CloseButton, DecisionPanel, InspectionForm } from './working-panels';

export const metadata: Metadata = { title: 'Complaint' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const stamp = (iso: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(iso));

export default async function ComplaintPage({ params }: { params: Promise<{ id: string }> }) {
  const [profile, { id }] = await Promise.all([requirePermission('manage_customers'), params]);
  if (!UUID.test(id)) notFound();
  const c = await getComplaintInternal(id);
  if (!c) notFound();
  const approver = canApproveDealers(profile);
  const toInspect = c.status === 'REGISTERED' || c.status === 'AWAITING_INSPECTION';
  const toClose = approver && (c.status === 'REJECTED' || c.status === 'PICKED_UP' || (c.status === 'APPROVED' && c.decision === 'CREDIT_NOTE'));

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <Link href="/complaints" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-primary">
        <ArrowLeft className="size-4" aria-hidden /> Dealer complaints
      </Link>
      <header className="reveal flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="page-title tabular-nums">{c.token_no}</h1>
          <p className="mt-1 text-sm text-muted">
            {c.firm}
            {c.dealer_code ? ` · ${c.dealer_code}` : ''} · {c.raised_by_name ?? 'Dealer'} · {stamp(c.created_at)}
          </p>
        </div>
        <Badge>{STAFF_STATUS_TEXT[c.status]}</Badge>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>Reported by the dealer</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm font-semibold">{c.product_name ? `${c.product_name} (${c.product_sku})` : (c.product_text ?? 'No product named')}</p>
          {c.description ? <p className="text-sm break-words whitespace-pre-line">{c.description}</p> : null}
          {c.voice_path && c.urls[c.voice_path] ? <VoicePlayer src={c.urls[c.voice_path]} /> : null}
          {c.photos.length ? (
            <ul className="flex flex-wrap gap-2">
              {c.photos.map((p) => (c.urls[p] ? <li key={p}><img src={c.urls[p]} alt="Photo from the dealer" width={112} height={112} loading="lazy" className="size-28 rounded-card border border-line object-cover" /></li> : null))}
            </ul>
          ) : null}
        </CardContent>
      </Card>

      {toInspect ? (
        <Card>
          <CardHeader>
            <CardTitle>Inspection</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {c.status === 'REGISTERED' ? <AcknowledgeButton id={c.id} /> : null}
            <InspectionForm id={c.id} />
          </CardContent>
        </Card>
      ) : null}

      {c.inspection ? (
        <Card>
          <CardHeader>
            <CardTitle>Inspection report</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <p className="text-xs text-muted">Internal. Not shown to the dealer.</p>
            <p className="text-sm">
              <span className="font-semibold">{RECOMMENDATION_LABEL[c.inspection.recommendation]}</span> · {c.inspection.inspector_name ?? 'Inspector'} · {stamp(c.inspection.created_at)}
            </p>
            {c.inspection.notes ? <p className="text-sm break-words whitespace-pre-line">{c.inspection.notes}</p> : null}
            {c.inspection.photos.length ? (
              <ul className="flex flex-wrap gap-2">
                {c.inspection.photos.map((p) => (c.urls[p] ? <li key={p}><img src={c.urls[p]} alt="Inspection photo" width={112} height={112} loading="lazy" className="size-28 rounded-card border border-line object-cover" /></li> : null))}
              </ul>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {c.status === 'INSPECTED' ? (
        <Card>
          <CardHeader>
            <CardTitle>Office decision</CardTitle>
          </CardHeader>
          <CardContent>
            {approver ? <DecisionPanel id={c.id} suggested={c.inspection?.recommendation ?? null} /> : <p className="text-sm text-muted">Waiting for the office to decide.</p>}
          </CardContent>
        </Card>
      ) : null}

      {c.decision || c.dealer_message ? (
        <Card>
          <CardHeader>
            <CardTitle>Outcome</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            {c.decision ? <p className="font-semibold">{DECISION_LABEL[c.decision]}</p> : <p className="font-semibold">Not approved</p>}
            {c.dealer_message ? <p className="break-words whitespace-pre-line text-ink-2">{c.dealer_message}</p> : null}
            {c.picked_up_at ? (
              <p className="text-muted">
                Picked up {stamp(c.picked_up_at)}
                {c.collector_name ? ` by ${c.collector_name}` : ''}.
              </p>
            ) : null}
            {c.pickup_photo_path && c.urls[c.pickup_photo_path] ? <img src={c.urls[c.pickup_photo_path]} alt="Photo taken at pickup" width={640} height={480} loading="lazy" className="max-h-72 w-full rounded-card object-contain" /> : null}
          </CardContent>
        </Card>
      ) : null}

      {toClose ? <CloseButton id={c.id} /> : null}
    </div>
  );
}
