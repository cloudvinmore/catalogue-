import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Alert } from '@/components/ui/card';
import { requireDealerReady } from '@/lib/dealer/context';
import type { DealerTeam } from '@/lib/dealer/shared';
import { createClient } from '@/lib/supabase/server';
import { TeamView } from './team-view';

export const metadata: Metadata = { title: 'Team' };

export default async function DealerTeamPage() {
  const context = await requireDealerReady();
  if (!context) return null;
  if (context.me.role !== 'dealer_owner') redirect('/dealer');
  const { data, error } = await (await createClient()).rpc('dealer_list_team');
  if (error) console.error('[dealer team]', error.message);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <h1 className="page-title reveal">Team</h1>
      {data ? (
        <TeamView team={data as DealerTeam} firm={context.org.firm} ownerName={context.me.full_name} />
      ) : (
        <Alert tone="error">Your team could not be loaded. Try again, or ask your salesperson.</Alert>
      )}
    </div>
  );
}
