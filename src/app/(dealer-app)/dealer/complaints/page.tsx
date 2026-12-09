import type { Metadata } from 'next';
import Link from 'next/link';
import { MessageSquareWarning, Plus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { DEALER_COMPLAINT_COLS, DEALER_STATUS_TEXT, type DealerComplaint } from '@/lib/complaints/shared';
import { requireDealerReady } from '@/lib/dealer/context';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Complaints' };
export const dynamic = 'force-dynamic';

const date = (iso: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(iso));

export default async function DealerComplaintsPage() {
  const context = await requireDealerReady();
  if (!context) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from('dealer_complaints').select(DEALER_COMPLAINT_COLS).order('created_at', { ascending: false }).limit(100);
  if (error) console.error('[dealer complaints]', error.message);
  const rows = (data ?? []) as unknown as DealerComplaint[];
  const ids = [...new Set(rows.flatMap((r) => (r.product_id ? [r.product_id] : [])))];
  const names = new Map<string, string>();
  if (ids.length) {
    const { data: products } = await supabase.from('dealer_products').select('id, name').in('id', ids);
    for (const p of products ?? []) names.set(p.id as string, p.name as string);
  }
  const isOwner = context.me.role === 'dealer_owner';

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <header className="reveal flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Complaints</h1>
          <p className="mt-1 text-sm text-muted">{isOwner ? 'Everything registered by your firm.' : 'The complaints you registered.'}</p>
        </div>
        <Link href="/dealer/complaints/new" className={buttonVariants()}>
          <Plus aria-hidden /> Register a complaint
        </Link>
      </header>

      {rows.length ? (
        <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
          {rows.map((c) => (
            <li key={c.id}>
              <Link href={`/dealer/complaints/${c.id}`} className="flex min-h-16 flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-tint/50">
                <span className="min-w-0">
                  <span className="block text-sm font-semibold tabular-nums">{c.token_no}</span>
                  <span className="block truncate text-xs text-muted">
                    {(c.product_id && names.get(c.product_id)) || c.product_text || 'No product named'} · {date(c.created_at)}
                  </span>
                </span>
                <Badge>{DEALER_STATUS_TEXT[c.status]}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon={<MessageSquareWarning />} title="No complaints yet">
          If something arrives damaged or stops working, register it here and follow what happens next.
        </EmptyState>
      )}
    </div>
  );
}
