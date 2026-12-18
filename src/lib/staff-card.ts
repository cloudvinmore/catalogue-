import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { CARD_TOKEN_RE } from '@/lib/auth/employee';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase/admin';
import { viaLocalProxy } from '@/lib/supabase/local-proxy';

export { dialDigits, formatDialNumber } from '@/lib/staff-pass';

export const STAFF_AVATAR_BUCKET = 'staff-avatars' as const;

/**
 * What the card function may tell a stranger (migrations 052 & 053).
 * An INACTIVE card carries the Staff ID, organisation, and optional desk phone only — never a name, photo,
 * personal number, joining date, blood group, or emergency phone.
 * Emergency fields (`bloodGroup`, `emergencyPhone`) come back ONLY on ACTIVE cards when `show_emergency_on_card = true`.
 * `profileId` stays server-only inside `ResolvedPublicStaffCard` and is NEVER included in `PublicStaffCard`.
 */
export type PublicStaffCard =
  | { status: 'INACTIVE'; employee_code: string | null; organisation: string | null; deskPhone: string | null }
  | {
      status: 'ACTIVE';
      employee_code: string;
      full_name: string;
      designation: string | null;
      department: string | null;
      organisation: string | null;
      photoUrl: string | null;
      phone: string | null;
      /** Joining date as `YYYY-MM-DD`. */
      doj: string | null;
      deskPhone: string | null;
      bloodGroup: string | null;
      emergencyPhone: string | null;
    };

export type ResolvedPublicStaffCard = {
  card: PublicStaffCard;
  /** Internal profile UUID used server-side ONLY for scan logging — never serialize to public HTML/client. */
  profileId: string | null;
};

/** A 10 minute link to one portrait. Service role: the visitor has no session and the bucket is private. */
export async function signAvatar(path: string | null): Promise<string | null> {
  if (!path) return null;
  const { data } = await createAdminClient().storage.from(STAFF_AVATAR_BUCKET).createSignedUrl(path, 600);
  return data?.signedUrl ? viaLocalProxy(data.signedUrl) : null;
}

/** Resolves a public staff ID token via anon RPC, separating server-only `profileId` from the public card payload. */
export async function resolvePublicStaffCard(token: string): Promise<ResolvedPublicStaffCard | null> {
  if (!CARD_TOKEN_RE.test(token)) return null;
  const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await anon.rpc('get_public_staff_card', { p_token: token });
  if (error) throw new Error('The card could not be checked.');
  const row = (data as Record<string, string | null | undefined>[] | null)?.[0];
  if (!row) return null;
  const profileId = row.profile_id || null;
  const deskPhone = row.desk_phone || null;
  if (row.status !== 'ACTIVE') {
    return {
      profileId,
      card: {
        status: 'INACTIVE',
        employee_code: row.employee_code || null,
        organisation: row.organisation || null,
        deskPhone,
      },
    };
  }
  return {
    profileId,
    card: {
      status: 'ACTIVE',
      employee_code: row.employee_code!,
      full_name: row.full_name!,
      designation: row.designation ?? null,
      department: row.department ?? null,
      organisation: row.organisation ?? null,
      photoUrl: await signAvatar(row.avatar_path ?? null),
      phone: row.public_phone ?? null,
      doj: row.doj || null,
      deskPhone,
      bloodGroup: row.blood_group || null,
      emergencyPhone: row.emergency_phone || null,
    },
  };
}

/** What anyone holding the card link may see. Asked as anon, so get_public_staff_card alone decides. */
export async function getPublicStaffCard(token: string): Promise<PublicStaffCard | null> {
  return (await resolvePublicStaffCard(token))?.card ?? null;
}
