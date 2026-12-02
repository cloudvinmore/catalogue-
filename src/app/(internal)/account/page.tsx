import type { Metadata } from 'next';
import { requireSession } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { InstallAppButton } from '@/components/install-app-button';
import { PasskeyManager, type PasskeyItem } from '@/components/passkey-manager';
import { ROLE_LABEL } from '@/lib/types';
import { removePasskey } from './actions';

export const metadata: Metadata = { title: 'My account' };

export default async function AccountPage() {
  const profile = await requireSession();
  // RLS: a user can read only their own passkey rows.
  const supabase = await createClient();
  const { data } = await supabase.from('user_passkeys').select('id, device_name, created_at, last_used_at').order('created_at');

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <div>
        <h1 className="page-title">My account</h1>
        <p className="text-muted">
          {profile.full_name}, {profile.designation ?? ROLE_LABEL[profile.role]}
        </p>
      </div>
      <PasskeyManager userId={profile.id} items={(data ?? []) as PasskeyItem[]} remove={removePasskey} />
      {/* Staff app only. Not for the owner: the staff app opens the staff door when signed out, which refuses the owner. */}
      {profile.role !== 'super_admin' ? (
        <InstallAppButton variant="card" title="Install INDFURN App" description="Open the catalogue from your home screen, full screen, without the browser bar." />
      ) : null}
    </div>
  );
}
