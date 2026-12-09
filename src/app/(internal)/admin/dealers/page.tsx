import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireSession } from '@/lib/auth/session';
import { canApproveDealers } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { Alert } from '@/components/ui/card';
import type { DealerOverview } from '@/lib/dealer/shared';
import { DealersView } from './dealers-view';

export const metadata: Metadata = { title: 'Dealers' };

export default async function DealersPage() {
  // The /admin layout admits media people too, so this page checks for itself (middleware and the RPC do as well).
  const profile = await requireSession();
  if (!canApproveDealers(profile)) redirect('/?denied=manage_customers');
  const { data, error } = await (await createClient()).rpc('admin_list_dealers');
  if (error) console.error('[dealers] list', error.message);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">Dealers</h1>
        <p className="mt-1.5 text-sm text-pretty text-muted">Each dealer signs in on one registered phone. Approve a registration to choose what they may see.</p>
      </div>
      {error ? (
        <Alert tone="error">
          Dealers could not be loaded. If this is the first time, run supabase/migrations/030_dealer_onboarding.sql and then 031_dealer_pricing_catalogue_team.sql in the Supabase SQL Editor, then reload.
        </Alert>
      ) : (
        <DealersView overview={data as DealerOverview} isOwner={profile.role === 'super_admin'} />
      )}
    </div>
  );
}
