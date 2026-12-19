import type { Metadata } from 'next';
import { requireSession } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { signOut } from '@/app/login/actions';
import { DeviceAppCard } from '@/components/account/device-app-card';
import { NotificationsCard } from '@/components/account/notifications-card';
import { ShowCardButton } from '@/components/account/show-card-button';
import { PasskeyManager, type PasskeyItem } from '@/components/passkey-manager';
import { LockNowButton } from '@/components/locked-note';
import { OwnPasswordForm } from '@/components/own-password-form';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { Lock } from 'lucide-react';
import { sharesOwnCard } from '@/lib/auth/permissions';
import { alertScope } from '@/lib/notifications/scope';
import { ROLE_LABEL } from '@/lib/types';
import { changeOwnPassword, removePasskey } from './actions';
import { ProfileCard } from './profile-card';

export const metadata: Metadata = { title: 'My account' };

export default async function AccountPage() {
  const profile = await requireSession();
  // RLS: a user can read only their own passkey rows.
  const supabase = await createClient();
  const [{ data }, { data: own }] = await Promise.all([
    supabase.from('user_passkeys').select('id, device_name, created_at, last_used_at').order('created_at'),
    // The phone and emergency fields are private columns (034): read through my_profile().
    supabase.rpc('my_profile').select('phone, show_phone_on_card, show_emergency_on_card, blood_group, emergency_phone, organisation, doj').maybeSingle(),
  ]);

  const role = ROLE_LABEL[profile.role];
  const department = profile.department && profile.department !== role ? profile.department : null;
  // Staff app only. Not for the owner: the staff app opens the staff door when signed out, which refuses the owner.
  // Not for INDFURN Team either: this page carries the Sales manifest, and their app installs from /ops/login.
  const canInstall = profile.role !== 'super_admin' && profile.role !== 'ops_staff';

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="page-title">My account</h1>
          <p className="mt-1 text-sm text-pretty text-muted">
            {[role, department].filter(Boolean).join(', ')}
            {profile.employee_code ? (
              <>
                {' · '}
                <span className="tabular-nums">{profile.employee_code}</span>
              </>
            ) : null}
          </p>
        </div>
        {/* Same rule as the top-bar card sharing: people who hand out their own public card. The server refuses everyone else again. */}
        {sharesOwnCard(profile) ? <ShowCardButton fullName={profile.full_name} detail={department ? `${role}, ${department}` : role} avatarUrl={profile.avatarUrl} /> : null}
      </header>

      <ProfileCard
        me={{
          id: profile.id,
          name: profile.full_name,
          detail: [profile.designation ?? ROLE_LABEL[profile.role], profile.employee_code].filter(Boolean).join(', '),
          avatarUrl: profile.avatarUrl,
          phone: own?.phone ?? '',
          showPhone: own?.show_phone_on_card ?? false,
          showEmergency: own?.show_emergency_on_card ?? false,
          bloodGroup: own?.blood_group ?? null,
          emergencyPhone: own?.emergency_phone ?? null,
          hasCard: profile.role !== 'super_admin',
          card: { designation: profile.designation, department: profile.department, organisation: own?.organisation ?? null, employee_code: profile.employee_code ?? '', doj: own?.doj ?? null },
        }}
      />

      <NotificationsCard userId={profile.id} scope={alertScope(profile)} />

      <Card>
        <CardHeader>
          <CardTitle>Security and sign-in</CardTitle>
        </CardHeader>
        <div className="divide-y divide-line">
          <div className="p-5">
            <OwnPasswordForm modal username={profile.employee_code ?? ''} change={changeOwnPassword} note="Change your login password. Face ID and fingerprint keep working." />
          </div>
          <PasskeyManager embedded userId={profile.id} items={(data ?? []) as PasskeyItem[]} remove={removePasskey} />
        </div>
      </Card>

      <DeviceAppCard canInstall={canInstall} />

      <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="font-semibold">Lock or sign out</h2>
          <p className="mt-0.5 text-sm text-pretty text-muted">Lock screen signs this device out until the next person signs in. Sign out ends your session here; you will need your password or Face ID to come back.</p>
        </div>
        <div className="flex flex-col gap-2 sm:shrink-0 sm:flex-row">
          <LockNowButton label="Lock screen" className={cn(buttonVariants({ variant: 'outline' }), 'w-full sm:w-auto')}>
            <Lock aria-hidden /> Lock screen
          </LockNowButton>
          <form action={signOut}>
            <Button type="submit" variant="outline" className="w-full sm:w-auto">
              Sign out
            </Button>
          </form>
        </div>
      </Card>
    </div>
  );
}
