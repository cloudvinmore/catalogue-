import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireSession } from '@/lib/auth/session';
import { canApproveDealers } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { Alert } from '@/components/ui/card';
import type { DealerEnquiryRow, DealerOverview } from '@/lib/dealer/shared';
import { DealersView } from './dealers-view';
import { ScreenshotInspector } from './screenshot-inspector';
import { TraceRefCode } from './trace-ref';

export const metadata: Metadata = { title: 'Dealers' };

export default async function DealersPage() {
  // The /admin layout admits media people too, so this page checks for itself (middleware and the RPC do as well).
  const profile = await requireSession();
  if (!canApproveDealers(profile)) redirect('/?denied=manage_customers');
  const { data, error } = await (await createClient()).rpc('admin_list_dealers');
  if (error) console.error('[dealers] list', error.message);

  // Recent enquiries per firm (032). RLS shows an approver every firm and a salesperson only their own firms; a missing
  // table (032 not pasted yet) just means no list.
  const enquiries: Record<string, DealerEnquiryRow[]> = {};
  const overview = data as DealerOverview | null;
  if (overview) {
    const names = new Map<string, string>();
    for (const d of overview.dealers) {
      if (d.owner) names.set(d.owner.id, d.contact_name ?? 'Owner');
      for (const s of d.staff ?? []) names.set(s.id, s.name);
    }
    const { data: rows, error: enquiryError } = await (await createClient())
      .from('dealer_enquiries')
      .select('id, dealer_org_id, sent_by, target, items, created_at')
      .order('created_at', { ascending: false })
      .limit(200);
    if (enquiryError) console.error('[dealers] enquiries', enquiryError.message);
    for (const r of (rows ?? []) as { id: string; dealer_org_id: string; sent_by: string; target: DealerEnquiryRow['target']; items: { name: string; sku: string; colour: string | null; qty: number }[]; created_at: string }[]) {
      const list = (enquiries[r.dealer_org_id] ??= []);
      if (list.length >= 5) continue;
      list.push({
        id: r.id,
        at: r.created_at,
        by: names.get(r.sent_by) ?? 'Dealer login',
        target: r.target,
        lines: r.items.map((i) => `${i.name}${i.colour ? ` · ${i.colour}` : ''} · ${i.sku} · Qty ${i.qty}`),
      });
    }
  }

  const intro = (
    <div className="min-w-0 flex-1 basis-64">
      <h1 className="page-title">Dealers</h1>
      <p className="mt-1.5 text-sm text-pretty text-muted">Each dealer signs in on one registered phone. Approve a registration to choose what they may see.</p>
    </div>
  );
  const tools = (
    <>
      <TraceRefCode owner={profile.role === 'super_admin'} />
      <ScreenshotInspector />
    </>
  );

  return (
    <div className="flex flex-col gap-4">
      {error ? (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            {intro}
            <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap [&>button]:max-sm:w-full">{tools}</div>
          </div>
        <Alert tone="error">
          Dealers could not be loaded. If this is the first time, run supabase/migrations/030_dealer_onboarding.sql and then 031_dealer_pricing_catalogue_team.sql in the Supabase SQL Editor, then reload.
        </Alert>
        </>
      ) : (
        <DealersView overview={data as DealerOverview} enquiries={enquiries} isOwner={profile.role === 'super_admin'} intro={intro} tools={tools} />
      )}
    </div>
  );
}
