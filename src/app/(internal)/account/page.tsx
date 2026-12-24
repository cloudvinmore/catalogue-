import type { Metadata } from 'next';
import { Bot, KeyRound, LogOut } from 'lucide-react';
import { requireSession } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { signOut } from '@/app/login/actions';
import { DigitalIdCard } from '@/components/account/digital-id-card';
import { InstallRow } from '@/components/account/install-row';
import { NotificationsRow } from '@/components/account/notifications-card';
import { PasskeyRow } from '@/components/account/passkey-row';
import type { PasskeyItem } from '@/components/passkey-manager';
import { OwnPasswordForm } from '@/components/own-password-form';
import { SettingsDialogRow } from '@/components/ui/settings-dialog';
import { SettingsGroup, SettingsRow } from '@/components/ui/settings-list';
import { Button } from '@/components/ui/button';
import { sharesOwnCard } from '@/lib/auth/permissions';
import { canRequestAiAccess } from '@/lib/mcp/access';
import { alertScope } from '@/lib/notifications/scope';
import { ROLE_LABEL } from '@/lib/types';
import { changeOwnPassword, removePasskey } from './actions';
import { CompanyRules } from './company-rules';
import { ProfileCard } from './profile-card';

export const metadata: Metadata = { title: 'Settings' };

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
  // The owner's company and rules settings (app_settings, the dealer firms) are read ONLY below, inside CompanyRules, for this role.
  const owner = profile.role === 'super_admin';
  const me = {
    id: profile.id,
    name: profile.full_name,
    detail: [profile.designation ?? ROLE_LABEL[profile.role], profile.employee_code].filter(Boolean).join(', '),
    avatarUrl: profile.avatarUrl,
    phone: own?.phone ?? '',
    showPhone: own?.show_phone_on_card ?? false,
    showEmergency: own?.show_emergency_on_card ?? false,
    bloodGroup: own?.blood_group ?? null,
    emergencyPhone: own?.emergency_phone ?? null,
    hasCard: !owner,
    card: { designation: profile.designation, department: profile.department, organisation: own?.organisation ?? null, employee_code: profile.employee_code ?? '', doj: own?.doj ?? null },
  };
  // "My QR" hands out the public card: say so when a customer would find no number on it.
  const noNumber = !me.phone ? 'Add your mobile number so customers can call you.' : me.showPhone ? null : 'Your phone number is hidden on your card. Show it so customers can call you.';

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 pb-32 lg:pb-12">
      <div className="flex flex-col gap-4">
        <h1 className="page-title">Settings</h1>
        {/* Same rule as top-bar card sharing: only staff who hand out their own public card get Show QR. Owner never does. */}
        <DigitalIdCard
          fullName={profile.full_name}
          role={role}
          designation={profile.designation}
          department={department}
          organisation={own?.organisation ?? null}
          employeeCode={profile.employee_code}
          avatarUrl={profile.avatarUrl}
          canShowQr={sharesOwnCard(profile)}
        />
        {!sharesOwnCard(profile) ? null : noNumber ? (
          <div className="-mt-2">
            <ProfileCard me={me} prompt={noNumber} />
          </div>
        ) : (
          <p className="-mt-1 px-1 text-[13px] text-muted">Tap My QR to let customers save your contact.</p>
        )}
      </div>

      <SettingsGroup title="Account & security">
        <ProfileCard me={me} />
        <SettingsDialogRow icon={<KeyRound />} label="Password" value="Change your password" title="Change password" note="Face ID and fingerprint keep working after a change." size="md" focusSelector='input[name="current"]'>
          <OwnPasswordForm inDialog username={profile.employee_code ?? ''} change={changeOwnPassword} note="Change your login password. Face ID and fingerprint keep working." />
        </SettingsDialogRow>
        <PasskeyRow userId={profile.id} items={(data ?? []) as PasskeyItem[]} remove={removePasskey} />
        <NotificationsRow userId={profile.id} scope={alertScope(profile)} />
        {canInstall ? <InstallRow appName="Indfurn Team app" /> : null}
      </SettingsGroup>

      {/* Managers and the warehouse desk only (067). Nobody else's page carries a word of it; the owner has it on the Admin page. */}
      {canRequestAiAccess(profile) ? (
        <SettingsGroup title="Tools">
          <SettingsRow href="/account/ai-access" prefetch={false} icon={<Bot />} label="AI assistant access" value="Check supplier PDFs with Claude or ChatGPT" />
        </SettingsGroup>
      ) : null}

      {owner ? <CompanyRules /> : null}

      <form action={signOut}>
        <Button type="submit" variant="outline" className="w-full text-danger">
          <LogOut aria-hidden /> Sign out
        </Button>
      </form>
    </div>
  );
}
