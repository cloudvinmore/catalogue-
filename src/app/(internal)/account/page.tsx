import type { Metadata } from 'next';
import { requireRole } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PasskeyManager, type PasskeyItem } from '@/components/passkey-manager';
import { ROLE_LABEL } from '@/lib/types';
import { removePasskey } from './actions';

export const metadata: Metadata = { title: 'My account' };

export default async function AccountPage() {
  const profile = await requireRole(['super_admin', 'sales_staff', 'warehouse_staff']);
  // RLS: a user can read only their own passkey rows.
  const supabase = await createClient();
  const { data } = await supabase.from('user_passkeys').select('id, device_name, created_at, last_used_at').order('created_at');

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <div>
        <h1 className="text-[26px] leading-tight font-semibold">My account</h1>
        <p className="text-muted">
          {profile.full_name}, {profile.designation ?? ROLE_LABEL[profile.role]}
        </p>
      </div>
      <PasskeyManager userId={profile.id} items={(data ?? []) as PasskeyItem[]} remove={removePasskey} />
    </div>
  );
}
