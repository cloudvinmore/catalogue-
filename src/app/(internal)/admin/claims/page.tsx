import type { Metadata } from 'next';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { requireRole } from '@/lib/auth/session';
import { signPrivatePaths } from '@/lib/products';
import { CLAIM_BUCKET, CLAIM_STATUSES, CLAIM_STATUS_LABEL, CLAIM_VIDEO_BUCKET, type ClaimStatus, type ClaimType } from '@/lib/validation/claim';
import { cn } from '@/lib/utils';
import { ShieldCheck } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { buttonVariants } from '@/components/ui/button';
import { ClaimReviewCard, type AdminClaim } from './claim-review-card';

export const metadata: Metadata = { title: 'Claims' };

type Row = {
  id: string;
  order_id: string | null;
  product_id: string | null;
  sku_scanned: string | null;
  quantity: number;
  claim_type: ClaimType;
  status: ClaimStatus;
  photos: string[];
  video_path: string | null;
  notes: string | null;
  resolution_note: string | null;
  customer_id: string | null;
  logged_by: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
};

export default async function AdminClaimsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  // Owner only (claim review). The /admin layout also admits catalogue editors, so this page checks for itself (middleware does too).
  await requireRole(['super_admin']);
  const { status: raw } = await searchParams;
  const status = (CLAIM_STATUSES as readonly string[]).includes(raw ?? '') ? (raw as ClaimStatus) : raw === 'ALL' ? null : 'OPEN';

  const supabase = await createClient();
  let query = supabase
    .from('damage_claims')
    .select('id, order_id, product_id, customer_id, sku_scanned, quantity, claim_type, status, photos, video_path, notes, resolution_note, logged_by, reviewed_by, reviewed_at, created_at')
    .order('created_at', { ascending: false })
    .limit(200);
  if (status) query = query.eq('status', status);
  const [{ data }, { data: counts }] = await Promise.all([query, supabase.from('damage_claims').select('status')]);
  const rows = (data ?? []) as Row[];

  const peopleIds = [...new Set(rows.flatMap((r) => [r.logged_by, r.reviewed_by]).filter((x): x is string => !!x))];
  const orderIds = [...new Set(rows.map((r) => r.order_id).filter((x): x is string => !!x))];
  const productIds = [...new Set(rows.map((r) => r.product_id).filter((x): x is string => !!x))];
  const customerIds = [...new Set(rows.map((r) => r.customer_id).filter((x): x is string => !!x))];
  const [{ data: people }, { data: orders }, { data: products }, { data: customers }, urls, videoUrls] = await Promise.all([
    peopleIds.length ? supabase.from('profiles').select('id, full_name, employee_code').in('id', peopleIds) : Promise.resolve({ data: [] }),
    orderIds.length ? supabase.from('orders_quotes').select('id, doc_number').in('id', orderIds) : Promise.resolve({ data: [] }),
    productIds.length ? supabase.from('products').select('id, name').in('id', productIds) : Promise.resolve({ data: [] }),
    customerIds.length ? supabase.from('customers').select('id, full_name, business_name').in('id', customerIds) : Promise.resolve({ data: [] }),
    signPrivatePaths(CLAIM_BUCKET, rows.flatMap((r) => r.photos), 60 * 60),
    signPrivatePaths(CLAIM_VIDEO_BUCKET, rows.map((r) => r.video_path).filter((p): p is string => !!p), 60 * 60),
  ]);
  const person = new Map((people ?? []).map((p) => [p.id, `${p.full_name} (${p.employee_code ?? '—'})`]));
  const orderDoc = new Map((orders ?? []).map((o) => [o.id as string, (o.doc_number as string | null) ?? null]));
  const customerName = new Map((customers ?? []).map((c) => [c.id, (c.business_name as string | null) || (c.full_name as string)]));
  const productName = new Map((products ?? []).map((p) => [p.id, p.name as string]));

  const tally = new Map<string, number>();
  for (const c of counts ?? []) tally.set(c.status, (tally.get(c.status) ?? 0) + 1);

  const claims: AdminClaim[] = rows.map((r) => ({
    id: r.id,
    orderId: r.order_id,
    orderDocNumber: r.order_id ? orderDoc.get(r.order_id) ?? null : null,
    sku: r.sku_scanned,
    quantity: Math.max(1, Number(r.quantity ?? 1)),
    productName: r.product_id ? productName.get(r.product_id) ?? null : null,
    productId: r.product_id,
    customerId: r.customer_id,
    customerName: r.customer_id ? customerName.get(r.customer_id) ?? null : null,
    claimType: r.claim_type,
    status: r.status,
    photos: r.photos.map((p) => urls[p]).filter(Boolean),
    video: r.video_path ? videoUrls[r.video_path] ?? null : null,
    notes: r.notes,
    resolutionNote: r.resolution_note,
    loggedBy: r.logged_by ? person.get(r.logged_by) ?? 'Unknown' : 'Unknown',
    reviewedBy: r.reviewed_by ? person.get(r.reviewed_by) ?? null : null,
    reviewedAt: r.reviewed_at,
    createdAt: r.created_at,
  }));

  const tabs: { key: string; label: string; count: number }[] = [
    ...CLAIM_STATUSES.map((s) => ({ key: s, label: CLAIM_STATUS_LABEL[s], count: tally.get(s) ?? 0 })),
    { key: 'ALL', label: 'All', count: (counts ?? []).length },
  ];
  const current = status ?? 'ALL';

  return (
    <div className="flex flex-col gap-4">
      <h1 className="page-title">Damage and return claims</h1>
      <nav aria-label="Claim status" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none]">
        <ul className="flex min-w-max gap-2">
          {tabs.map((t) => (
            <li key={t.key}>
              <Link
                href={`/admin/claims?status=${t.key}`}
                aria-current={current === t.key ? 'page' : undefined}
                className={cn('block rounded-full border border-line bg-surface px-3 py-1.5 text-sm', current === t.key && 'border-primary bg-primary text-on-primary')}
              >
                {t.label} <span className="opacity-70">{t.count}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {claims.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck />}
          title={status ? `No ${CLAIM_STATUS_LABEL[status].toLowerCase()} claims` : 'No claims logged yet'}
          actions={
            status ? (
              <Link href="/admin/claims" className={buttonVariants({ variant: 'outline' })}>
                Show all claims
              </Link>
            ) : null
          }
        >
          {status ? 'Nothing is waiting in this status right now.' : 'Claims staff log against delivered orders arrive here for review.'}
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-3">
          {claims.map((c) => (
            <li key={c.id}>
              <ClaimReviewCard claim={c} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
