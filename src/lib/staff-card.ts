import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { CARD_TOKEN_RE } from '@/lib/auth/employee';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase/admin';
import { viaLocalProxy } from '@/lib/supabase/local-proxy';

export const STAFF_AVATAR_BUCKET = 'staff-avatars' as const;

export type PublicStaffCard =
  | { status: 'INACTIVE' }
  | {
      status: 'ACTIVE';
      employee_code: string;
      full_name: string;
      designation: string | null;
      department: string | null;
      organisation: string | null;
      photoUrl: string | null;
      phone: string | null;
    };

/** A 10 minute link to one portrait. Service role: the visitor has no session and the bucket is private. */
export async function signAvatar(path: string | null): Promise<string | null> {
  if (!path) return null;
  const { data } = await createAdminClient().storage.from(STAFF_AVATAR_BUCKET).createSignedUrl(path, 600);
  return data?.signedUrl ? viaLocalProxy(data.signedUrl) : null;
}

/** What anyone holding the card link may see. Asked as anon, so get_public_staff_card alone decides. */
export async function getPublicStaffCard(token: string): Promise<PublicStaffCard | null> {
  if (!CARD_TOKEN_RE.test(token)) return null;
  const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await anon.rpc('get_public_staff_card', { p_token: token });
  if (error) throw new Error('The card could not be checked.');
  const row = (data as Record<string, string | null>[] | null)?.[0];
  if (!row) return null;
  if (row.status !== 'ACTIVE') return { status: 'INACTIVE' };
  return {
    status: 'ACTIVE',
    employee_code: row.employee_code!,
    full_name: row.full_name!,
    designation: row.designation,
    department: row.department,
    organisation: row.organisation,
    photoUrl: await signAvatar(row.avatar_path),
    phone: row.public_phone,
  };
}

/** Digits for tel: and wa.me, with India's code added to a bare 10 digit number. */
export function dialDigits(phone: string): string {
  const d = phone.replace(/\D/g, '');
  return d.length === 10 ? `91${d}` : d;
}
