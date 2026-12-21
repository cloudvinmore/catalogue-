import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { requireRole } from '@/lib/auth/session';
import { TEAM_ROLES, canManageTeam, isTeamRole } from '@/lib/auth/permissions';
import { readTeamDeviceDetails } from '@/lib/device/team';
import { getCardScanSummary } from '@/lib/staff-card-scans';
import { CardScansHeader } from '@/components/staff/card-scans-sheet';
import { createClient } from '@/lib/supabase/server';
import { withAvatarUrls } from '@/lib/staff-avatars';
import { Select } from '@/components/ui/form';
import type { EmployeeRow } from '@/lib/types';
import { TeamView } from './team-view';

export const metadata: Metadata = { title: 'Team' };

const COLUMNS = 'id, employee_code, full_name, phone, designation, department, organisation, doj, blood_group, emergency_phone, role, is_active, approval_status, created_at, manager_id, permissions, id_card_token, avatar_path, show_phone_on_card, show_emergency_on_card';

/**
 * A manager sees ONLY the people who report to them (manager_id = their id). The owner opens the same screen for any manager
 * (?manager=<id>). The layout already requires the manage_team flag; every write is checked again in ./actions and in Postgres.
 */
export default async function TeamPage({ searchParams }: { searchParams: Promise<{ manager?: string }> }) {
  const me = await requireRole(['super_admin', 'manager']);
  const { manager } = await searchParams;
  const supabase = await createClient();

  let leader = { id: me.id, full_name: me.full_name, department: me.department, organisation: null as string | null };
  let managers: { id: string; full_name: string; employee_code: string | null; department: string | null }[] = [];
  // Private card columns come only through staff_profiles() (034): the owner's everyone, a manager's own team.
  const readTeam = async (leaderId: string) => supabase.rpc('staff_profiles').select(COLUMNS).eq('manager_id', leaderId).in('role', TEAM_ROLES).order('employee_code');
  let teamRead: ReturnType<typeof readTeam> | null = null;
  const scanSummaryPromise = getCardScanSummary();

  if (me.role === 'super_admin') {
    const { data } = await supabase.from('profiles').select('id, full_name, employee_code, department, organisation').eq('role', 'manager').eq('is_active', true).order('employee_code');
    managers = data ?? [];
    const chosen = (data ?? []).find((m) => m.id === manager) ?? (data ?? [])[0];
    if (!chosen) {
      return (
        <div className="flex max-w-xl flex-col gap-2">
          <h1 className="page-title">Team</h1>
          <p className="text-muted">There are no active managers yet. Add one from the staff list, then open their team here.</p>
          <Link href="/admin/employees" className="underline underline-offset-4">
            Go to staff
          </Link>
        </div>
      );
    }
    leader = { id: chosen.id, full_name: chosen.full_name, department: chosen.department, organisation: chosen.organisation };
  } else {
    // A manager's team is their own: both reads can start together.
    teamRead = readTeam(me.id);
    const { data } = await supabase.from('profiles').select('organisation').eq('id', me.id).maybeSingle();
    leader.organisation = data?.organisation ?? null;
  }

  const [{ data }, scanSummary] = await Promise.all([teamRead ?? readTeam(leader.id), scanSummaryPromise]);
  const team = await withAvatarUrls((data ?? []) as EmployeeRow[]);
  // Service role read, so the ids are filtered again here: only people reporting to this team, never the owner or a manager.
  // Checked here and not only in the layout, which renders alongside the page.
  const devices = canManageTeam(me) ? await readTeamDeviceDetails(team.filter((m) => m.manager_id === leader.id && isTeamRole(m.role)).map((m) => m.id)) : null;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <CardScansHeader
        title={me.role === 'super_admin' ? `${leader.full_name.split(/\s+/)[0]}’s team` : 'Your team'}
        subtitle={`${leader.department ?? 'Your department'}. Add people, switch features on or off, and print their ID cards.`}
        summary={scanSummary}
        scopeLabel={
          me.role === 'super_admin'
            ? 'Live scans, contact taps, and revoked ID alerts across all staff.'
            : 'Live scans, contact taps, and revoked ID alerts for your card and your direct team.'
        }
      />

      {me.role === 'super_admin' && managers.length > 1 ? (
        <form className="flex items-center gap-2" action="/team" method="get">
          <label htmlFor="manager" className="text-sm font-medium">
            Team of
          </label>
          <Select id="manager" name="manager" defaultValue={leader.id} className="max-w-xs">
            {managers.map((m) => (
              <option key={m.id} value={m.id}>
                {m.full_name} ({m.employee_code})
              </option>
            ))}
          </Select>
          <button className="h-11 rounded-full border border-line-strong bg-surface px-4 text-sm font-semibold hover:border-primary" type="submit">
            Open
          </button>
        </form>
      ) : null}

      <TeamView
        team={team}
        devices={devices}
        leaderId={leader.id}
        leaderDepartment={leader.department}
        leaderOrganisation={leader.organisation}
        holder={me.role === 'manager' ? me.permissions : undefined}
        asOwner={me.role === 'super_admin'}
      />
    </div>
  );
}
