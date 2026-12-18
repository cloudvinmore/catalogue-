import type { Metadata } from 'next';
import { requireSession } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { InstallAppButton } from '@/components/install-app-button';
import { PasskeyManager, type PasskeyItem } from '@/components/passkey-manager';
import { ROLE_LABEL } from '@/lib/types';
import { OwnPasswordForm } from '@/components/own-password-form';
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

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <h1 className="page-title">My account</h1>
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
      <PasskeyManager userId={profile.id} items={(data ?? []) as PasskeyItem[]} remove={removePasskey} />
      <OwnPasswordForm username={profile.employee_code ?? ''} change={changeOwnPassword} note="Face ID and fingerprint keep working after a change." />
      {/* Staff app only. Not for the owner: the staff app opens the staff door when signed out, which refuses the owner. */}
      {/* Not for INDFURN Team either: this page carries the Sales manifest, and their app installs from /ops/login. */}
      {profile.role !== 'super_admin' && profile.role !== 'ops_staff' ? (
        <InstallAppButton variant="card" title="Install INDFURN App" description="Open the catalogue from your home screen, full screen, without the browser bar." />
      ) : null}
    </div>
  );
}
