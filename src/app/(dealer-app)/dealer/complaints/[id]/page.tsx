import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { LiveRefresh } from '@/components/complaints/live-refresh';
import { PickupQr } from '@/components/complaints/pickup-qr';
import { StatusTimeline } from '@/components/complaints/status-timeline';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { VoicePlayer } from '@/components/voice-recorder';
import { COMPLAINT_BUCKET, DEALER_COMPLAINT_COLS, DECISION_LABEL, needsPickup, type DealerComplaint } from '@/lib/complaints/shared';
import { requireDealerReady } from '@/lib/dealer/context';
import { signPrivatePaths } from '@/lib/products';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Complaint' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const stamp = (iso: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(iso));

export default async function DealerComplaintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await requireDealerReady())) return null;
  if (!UUID.test(id)) notFound();
  const supabase = await createClient();
  // Only the dealer-safe columns exist on this table; the inspection lives in a table a dealer cannot read.
  const { data } = await supabase.from('dealer_complaints').select(DEALER_COMPLAINT_COLS).eq('id', id).maybeSingle();
  if (!data) notFound();
  const c = data as unknown as DealerComplaint;
  let product: string | null = c.product_text;
  if (c.product_id) {
    const { data: p } = await supabase.from('dealer_products').select('name').eq('id', c.product_id).maybeSingle();
    product = (p?.name as string | undefined) ?? c.product_text;
  }
  const urls = await signPrivatePaths(COMPLAINT_BUCKET, [...(c.voice_path ? [c.voice_path] : []), ...c.photos, ...(c.pickup_photo_path ? [c.pickup_photo_path] : [])], 60 * 60);
  const waiting = c.status !== 'CLOSED';
  const showQr = c.status === 'APPROVED' && needsPickup(c.decision) && c.pickup_token;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      {waiting ? <LiveRefresh /> : null}
      <Link href="/dealer/complaints" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-primary">
        <ArrowLeft className="size-4" aria-hidden /> Complaints
      </Link>
      <header className="reveal">
        <h1 className="page-title tabular-nums">{c.token_no}</h1>
        <p className="mt-1 text-sm text-muted">
          {product ?? 'No product named'} · registered {stamp(c.created_at)}
        </p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>Progress</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <StatusTimeline status={c.status} decision={c.decision} />
          {c.dealer_message ? (
            <div className="rounded-card bg-tint p-3">
              <p className="micro text-muted">Message from INDFURN</p>
              <p className="mt-1 text-sm break-words whitespace-pre-line">{c.dealer_message}</p>
            </div>
          ) : null}
          {c.status === 'APPROVED' && c.decision ? <p className="text-sm font-semibold">Decision: {DECISION_LABEL[c.decision]}</p> : null}
        </CardContent>
      </Card>

      {showQr ? (
        <Card>
          <CardHeader>
            <CardTitle>Return pickup</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col items-center gap-3 text-center">
            <PickupQr token={c.pickup_token!} />
            <p className="max-w-sm text-sm text-pretty text-muted">Show this code to the INDFURN collector. It works once.</p>
          </CardContent>
        </Card>
      ) : null}
      {c.picked_up_at ? (
        <Card>
          <CardHeader>
            <CardTitle>Picked up</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <p className="text-sm">
              {c.collector_name ? `${c.collector_name} collected it` : 'Collected'} on {stamp(c.picked_up_at)}.
            </p>
            {c.pickup_photo_path && urls[c.pickup_photo_path] ? <img src={urls[c.pickup_photo_path]} alt="Photo taken at pickup" width={640} height={480} loading="lazy" className="max-h-72 w-full rounded-card object-contain" /> : null}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>What you reported</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {c.description ? <p className="text-sm break-words whitespace-pre-line">{c.description}</p> : null}
          {c.voice_path && urls[c.voice_path] ? <VoicePlayer src={urls[c.voice_path]} /> : null}
          {c.photos.length ? (
            <ul className="flex flex-wrap gap-2">
              {c.photos.map((p) =>
                urls[p] ? (
                  <li key={p}>
                    <img src={urls[p]} alt="Photo you attached" width={112} height={112} loading="lazy" className="size-28 rounded-card border border-line object-cover" />
                  </li>
                ) : null,
              )}
            </ul>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
