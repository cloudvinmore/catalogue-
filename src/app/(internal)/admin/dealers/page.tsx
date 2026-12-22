import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { redirect } from 'next/navigation';
import { requireSession } from '@/lib/auth/session';
import { MEDIA_ACCESS, canAccess, canApproveDealers } from '@/lib/auth/permissions';
import { listDealerBranding, withLogoUrls } from '@/lib/dealer/branding';
import { createClient } from '@/lib/supabase/server';
import { Alert } from '@/components/ui/card';
import type { DealerEnquiryRow, DealerOverview } from '@/lib/dealer/shared';
import type { DealerBrandingMap } from './dealer-format';
import { DealersView } from './dealers-view';
import { SecurityTools } from './security-tools';

export const metadata: Metadata = { title: 'Dealers' };

export default async function DealersPage() {
  // The /admin layout admits media people too, so this page checks for itself (middleware and the RPC do as well).
  const profile = await requireSession();
  if (!canApproveDealers(profile)) redirect('/?denied=manage_customers');
  const supabase = await createClient();
  // Only callers matching SQL app.can_brand_dealers() request firm logos; others fall back cleanly to monograms.
  const canSeeBranding = canAccess(profile, MEDIA_ACCESS);
  const [{ data, error }, brandingRows] = await Promise.all([
    supabase.rpc('admin_list_dealers'),
    canSeeBranding ? listDealerBranding() : Promise.resolve(null),
  ]);
  if (error) console.error('[dealers] list', error.message);

  // Recent enquiries per firm (032). RLS shows an approver every firm and a salesperson only their own firms; a missing
  // table (032 not pasted yet) just means no list.
  const enquiries: Record<string, DealerEnquiryRow[]> = {};
  const branding: DealerBrandingMap = {};
  const overview = data as DealerOverview | null;
  const [, signedFirms] = await Promise.all([
    (async () => {
      if (!overview) return;
      const names = new Map<string, string>();
      for (const d of overview.dealers) {
        if (d.owner) names.set(d.owner.id, d.contact_name ?? 'Owner');
        for (const s of d.staff ?? []) names.set(s.id, s.name);
      }
      const { data: rows, error: enquiryError } = await supabase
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
    })(),
    brandingRows?.length ? withLogoUrls(brandingRows) : Promise.resolve([]),
  ]);

  for (const firm of signedFirms) {
    branding[firm.id] = { logoUrl: firm.logoUrl, city: firm.city };
  }

  const tools = <SecurityTools owner={profile.role === 'super_admin'} />;

  return (
    <div className="flex flex-col gap-4">
      {/* A manager reaches Dealers from Settings, Workspace (a top-level page for them); the owner from the /admin hub. */}
      {profile.role === 'super_admin' ? <div className="-mb-3"><PageBackLink href="/admin" label="Admin" /></div> : null}
      {error ? (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h1 className="page-title">Dealer accounts</h1>
            {tools}
          </div>
          <Alert tone="error">
            Dealers could not be loaded. If this is the first time, run supabase/migrations/030_dealer_onboarding.sql and then 031_dealer_pricing_catalogue_team.sql in the Supabase SQL Editor, then reload.
          </Alert>
        </>
      ) : (
        <DealersView overview={data as DealerOverview} branding={branding} enquiries={enquiries} isOwner={profile.role === 'super_admin'} tools={tools} />
      )}
    </div>
  );
}
