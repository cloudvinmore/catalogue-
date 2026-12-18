import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { CARD_TOKEN_RE } from '@/lib/auth/employee';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase/admin';
import { viaLocalProxy } from '@/lib/supabase/local-proxy';

export const STAFF_AVATAR_BUCKET = 'staff-avatars' as const;

/**
 * What the card function may tell a stranger (migration 052). An INACTIVE card carries the Staff ID and the company only, never
 * a name, photo, number or date; both kinds carry the company's own desk number once the owner has filled it in. Before 052 is
 * run, the new fields simply come back null and the pass shows without them.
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
      /** Joining date as `YYYY-MM-DD`; the pass prints only its year. */
      doj: string | null;
      deskPhone: string | null;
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
  const row = (data as Record<string, string | null | undefined>[] | null)?.[0];
  if (!row) return null;
  const deskPhone = row.desk_phone || null;
  if (row.status !== 'ACTIVE') return { status: 'INACTIVE', employee_code: row.employee_code || null, organisation: row.organisation || null, deskPhone };
  return {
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
  };
}

/** Digits for tel: and wa.me, with India's code added to a bare 10 digit number (a trunk "0" before it, as on a landline, or "00" before a country code, is dropped). */
export function dialDigits(phone: string): string {
  let d = phone.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d.length === 10 ? `91${d}` : d;
}

/** A number as it is read aloud: "+91 98470 12345" for an Indian mobile, "+<digits>" for anything else. Input is `dialDigits` output. */
export function formatDialNumber(digits: string): string {
  return digits.length === 12 && digits.startsWith('91') ? `+91 ${digits.slice(2, 7)} ${digits.slice(7)}` : `+${digits}`;
}
