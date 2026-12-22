import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Alert } from '@/components/ui/card';
import { requireDealerReady } from '@/lib/dealer/context';
import type { DealerTeam } from '@/lib/dealer/shared';
import { STAFF_AVATAR_BUCKET } from '@/lib/staff-card';
import { signMediaPaths } from '@/lib/storage-urls';
import { createClient } from '@/lib/supabase/server';
import { TeamView } from './team-view';

export const metadata: Metadata = { title: 'Team' };

export default async function DealerTeamPage() {
  const context = await requireDealerReady();
  if (!context) return null;
  if (context.me.role !== 'dealer_owner') redirect('/dealer');
  const { data, error } = await (await createClient()).rpc('dealer_list_team');
  if (error) console.error('[dealer team]', error.message);
  const team = data as DealerTeam | null;
  const logoPath = context.org.firm_logo_path;
  // Paths from this firm's own list, signed with this session: Storage rules allow nothing else.
  const photos = await signMediaPaths(STAFF_AVATAR_BUCKET, [logoPath, ...(team?.staff.map((m) => m.avatar_path) ?? [])].filter((p): p is string => !!p));

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <h1 className="page-title reveal">Team</h1>
      {team ? (
        <TeamView team={team} firm={context.org.firm} ownerName={context.me.full_name} photos={photos} logo={logoPath ? (photos[logoPath] ?? null) : null} />
      ) : (
        <Alert tone="error">Unable to load your team. Please try again, or contact your INDFURN salesperson.</Alert>
      )}
    </div>
  );
}
