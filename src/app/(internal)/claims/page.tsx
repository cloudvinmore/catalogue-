import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Plus } from 'lucide-react';
import { getViewer } from '@/lib/catalogue';
import { canAccess } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { signPrivatePaths } from '@/lib/products';
import { CLAIM_BUCKET, CLAIM_TYPE_LABEL, type ClaimStatus, type ClaimType } from '@/lib/validation/claim';
import { ClaimStatusBadge } from '@/components/claim-status-badge';
import { Alert } from '@/components/ui/card';
import { buttonVariants } from '@/components/ui/button';

export const metadata: Metadata = { title: 'My claims' };

type Row = { id: string; sku_scanned: string | null; claim_type: ClaimType; status: ClaimStatus; photos: string[]; notes: string | null; resolution_note: string | null; created_at: string };

export default async function MyClaimsPage({ searchParams }: { searchParams: Promise<{ logged?: string }> }) {
  const [{ logged }, viewer] = await Promise.all([searchParams, getViewer()]);
  if (!viewer) redirect('/login');
  if (!canAccess(viewer.profile, 'log_claims')) redirect('/?denied=1');

  const supabase = await createClient();
  const { data } = await supabase
    .from('damage_claims')
    .select('id, sku_scanned, claim_type, status, photos, notes, resolution_note, created_at')
    .eq('logged_by', viewer.profile.id)
    .order('created_at', { ascending: false })
    .limit(50);
  const rows = (data ?? []) as Row[];
  const urls = await signPrivatePaths(CLAIM_BUCKET, rows.flatMap((r) => r.photos.slice(0, 1)));
  const fmt = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-bold">My claims</h1>
        <Link href="/claims/new" className={buttonVariants({ size: 'sm' })}>
          <Plus /> Log a claim
        </Link>
      </div>
      {logged ? <Alert tone="ok">Claim submitted. The admin will review it.</Alert> : null}
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line bg-surface p-6 text-center text-sm text-muted">
          No claims yet. Scan a damaged item and tap “Log damage / return claim”.
        </p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
          {rows.map((r) => (
            <li key={r.id} className="flex gap-3 p-3">
              <span className="size-16 shrink-0 overflow-hidden rounded-md bg-paper">
                {r.photos[0] && urls[r.photos[0]] ? <img src={urls[r.photos[0]]} alt="" loading="lazy" className="size-full object-cover" /> : null}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{CLAIM_TYPE_LABEL[r.claim_type].label}</span>
                  <ClaimStatusBadge status={r.status} />
                </div>
                <p className="font-mono text-sm text-muted">{r.sku_scanned ?? '—'}</p>
                <p className="text-xs text-muted">{fmt.format(new Date(r.created_at))}</p>
                {r.resolution_note ? <p className="mt-1 text-sm">Admin: {r.resolution_note}</p> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
