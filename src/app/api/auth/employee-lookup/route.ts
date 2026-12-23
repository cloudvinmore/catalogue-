import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { CARD_TOKEN_RE } from '@/lib/auth/employee';
import { resolveEmployeeLookup, type StaffProfileLookupRow } from '@/lib/auth/employee-lookup';
import { createAdminClient } from '@/lib/supabase/admin';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { signAvatar } from '@/lib/staff-card';
import { passkeysForUser } from '@/lib/webauthn/store';

const Body = z
  .object({ employee_code: z.string().max(40).optional(), cardToken: z.string().toLowerCase().regex(CARD_TOKEN_RE).optional(), portal: z.string().optional() })
  .refine((b) => (b.employee_code === undefined) !== (b.cardToken === undefined));
const noStore = { 'Cache-Control': 'no-store' };
const PROFILE_COLUMNS = 'id, employee_code, full_name, designation, department, avatar_path, role, is_active, approval_status';

/**
 * Pre-login greeting for the portal the person is standing at (`/login` sends `portal: 'staff'`, `/ops/login` sends
 * `portal: 'ops'`). A typed ID (guessable) gets ONLY the first name and whether a Face ID / fingerprint device exists, and
 * only for an active, approved account whose role belongs to this portal. Unknown, inactive, unapproved, wrong-door IDs and
 * PAUSED/REVOKED `staff_cards` all get the identical `{ found: false }`. Never returns a token or session: the password or
 * passkey step is always required.
 * A scanned card link (`cardToken`, 192-bit) is verified strictly against `public.staff_cards` (`status = 'ACTIVE'`) and
 * resolves dynamically via `profile_id`, so renamed Staff IDs, restores, and reassignments keep working while paused or
 * revoked physical cards are refused immediately. The owner is never resolved from a card link.
 */
export async function POST(req: NextRequest) {
  const limited = rateLimit(`lookup:${clientIp(req.headers)}`, 20, 60_000);
  if (!limited.ok) {
    return NextResponse.json({ error: 'Too many attempts. Please wait a minute.' }, { status: 429, headers: { 'Retry-After': String(limited.retryAfterSec), ...noStore } });
  }

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ found: false }, { status: 400, headers: noStore });

  const admin = createAdminClient();
  try {
    const result = await resolveEmployeeLookup(parsed.data, {
      async findCardByToken(token) {
        const { data, error } = await admin
          .from('staff_cards')
          .select('profile_id, status')
          .eq('token', token)
          .maybeSingle();
        if (error) throw error;
        return data;
      },
      async findProfileById(profileId) {
        const { data, error } = await admin
          .from('profiles')
          .select(PROFILE_COLUMNS)
          .eq('id', profileId)
          .maybeSingle();
        if (error) throw error;
        return (data as StaffProfileLookupRow | null) ?? null;
      },
      async findProfileByCode(employeeCode) {
        const { data, error } = await admin
          .from('profiles')
          .select(PROFILE_COLUMNS)
          .eq('employee_code', employeeCode)
          .maybeSingle();
        if (error) throw error;
        return (data as StaffProfileLookupRow | null) ?? null;
      },
      async hasPasskey(profileId) {
        return (await passkeysForUser(profileId)).length > 0;
      },
      signAvatar,
    });
    return NextResponse.json(result, { headers: noStore });
  } catch (err) {
    console.error('[employee-lookup]', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Unable to continue. Please try again shortly.' }, { status: 500, headers: noStore });
  }
}
