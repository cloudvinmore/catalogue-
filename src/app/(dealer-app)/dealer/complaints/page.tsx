import type { Metadata } from 'next';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { ComplaintList } from '@/components/complaints/complaint-list';
import { PillLinks } from '@/components/pill-links';
import { PushOptIn } from '@/components/push-opt-in';
import { buttonVariants } from '@/components/ui/button';
import {
  CARD_STATUS_TEXT,
  COMPLAINT_FILTERS,
  DEALER_COMPLAINT_COLS,
  dealerStatusText,
  matchesFilter,
  parseComplaintFilter,
  type ComplaintTicket,
  type DealerComplaint,
} from '@/lib/complaints/shared';
import { dealerProductBriefs } from '@/lib/dealer/catalogue';
import { requireDealerReady } from '@/lib/dealer/context';
import { requireDealerComplaintsOpen } from '@/lib/dealer/features';
import { getSessionProfile } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Complaints' };
export const dynamic = 'force-dynamic';

export default async function DealerComplaintsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const [context, { status }] = await Promise.all([requireDealerReady(), searchParams]);
  if (!context) return null;
  await requireDealerComplaintsOpen();
  const [supabase, profile] = await Promise.all([createClient(), getSessionProfile()]);
  const { data, error } = await supabase.from('dealer_complaints').select(DEALER_COMPLAINT_COLS).order('created_at', { ascending: false }).limit(100);
  // A failed read must not look like "nothing registered".
  if (error) throw new Error('The complaints could not be loaded.');
  const rows = (data ?? []) as unknown as DealerComplaint[];
  const filter = parseComplaintFilter(status);
  const shown = rows.filter((r) => matchesFilter(filter, r.status));
  const products = await dealerProductBriefs(shown.flatMap((r) => (r.product_id ? [r.product_id] : [])));
  const tickets: ComplaintTicket[] = shown.map((r) => {
    const product = r.product_id ? products.get(r.product_id) : undefined;
    return {
      id: r.id,
      href: `/dealer/complaints/${r.id}`,
      tokenNo: r.token_no,
      status: r.status,
      // The short word, except the two milestones a dealer is waiting for, which are written out.
      statusText: (r.status === 'PICKED_UP' && r.received_at) || (r.status === 'CLOSED' && r.credit_note_ref) ? dealerStatusText(r.status, r) : CARD_STATUS_TEXT[r.status],
      createdAt: r.created_at,
      item: product?.name ?? r.product_text,
      preview: r.description,
      hasVoice: Boolean(r.voice_path),
      photoCount: r.photos.length,
      thumbUrl: product?.thumbUrl ?? null,
    };
  });
  const isOwner = context.me.role === 'dealer_owner';
  const newComplaint = (
    <Link href="/dealer/complaints/new" className={buttonVariants()}>
      <Plus aria-hidden /> New complaint
    </Link>
  );

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <header className="reveal flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Complaints</h1>
          <p className="mt-1.5 text-sm text-muted tabular-nums">
            {rows.length} {rows.length === 1 ? 'complaint' : 'complaints'} {isOwner ? 'from your firm' : 'you registered'}
          </p>
        </div>
        {newComplaint}
      </header>

      {profile ? <PushOptIn userId={profile.id} note="Your phone tells you as soon as INDFURN decides on a complaint." /> : null}

      {rows.length ? (
        <PillLinks
          label="Filter by stage"
          layoutId="dealer-complaint-filter"
          current={filter.key}
          items={COMPLAINT_FILTERS.map((f) => ({ key: f.key, label: f.label, href: f.key === 'all' ? '/dealer/complaints' : `/dealer/complaints?status=${f.key}` }))}
        />
      ) : null}

      <ComplaintList
        key={filter.key}
        tickets={tickets}
        emptyTitle={rows.length ? `Nothing under ${filter.label}` : 'No complaints yet'}
        emptyText={rows.length ? 'Choose All to see every complaint.' : 'If something arrives damaged or stops working, register it here and follow what happens next.'}
        emptyAction={rows.length ? undefined : newComplaint}
      />
    </div>
  );
}
