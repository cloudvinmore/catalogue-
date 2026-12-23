import 'server-only';
import { createHash } from 'node:crypto';
import { createServerClient } from '@supabase/ssr';
import { cookies, headers } from 'next/headers';
import { after } from 'next/server';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/env';
import { istDay } from '@/lib/ist-date';
import { clientIp } from '@/lib/rate-limit';
import type { PublicStaffCard, ResolvedPublicStaffCard } from '@/lib/staff-card';
import {
  compactScanDeviceLabel,
  decodeGeoHeader,
  isBotOrPrefetchRequest,
  type CardScanEvent,
  type CardScanRow,
  type CardScanSummary,
} from '@/lib/staff-card-scans-shared';
import { CARD_TOKEN_RE } from '@/lib/auth/employee';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

const VIEW_DEDUPE_MS = 2 * 60_000;

export type ScanMeta = {
  city: string | null;
  region: string | null;
  country: string | null;
  deviceLabel: string;
  visitorHash: string;
};

/** Daily salted 16-hex hash of a visitor IP so unique counts never store raw IP addresses. */
export function hashVisitorIp(ip: string, day = istDay()): string {
  const secret = process.env.VISIT_COOKIE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || 'indfurn-card-scan-salt';
  return createHash('sha256').update(`${ip}|${day}|${secret}`).digest('hex').slice(0, 16);
}

/** Extracts privacy-safe scan metadata from request headers, or returns null when the request is a bot/prefetch. */
export function extractScanMetadata(reqHeaders: Headers, method = 'GET'): ScanMeta | null {
  if (isBotOrPrefetchRequest(reqHeaders, method)) return null;
  const ip = clientIp(reqHeaders);
  return {
    city: decodeGeoHeader(reqHeaders.get('x-vercel-ip-city'), 100),
    region: decodeGeoHeader(reqHeaders.get('x-vercel-ip-country-region'), 100),
    country: decodeGeoHeader(reqHeaders.get('x-vercel-ip-country'), 16)?.toUpperCase() ?? null,
    deviceLabel: compactScanDeviceLabel(reqHeaders.get('user-agent')),
    visitorHash: hashVisitorIp(ip),
  };
}

type CookieSnap = { name: string; value: string };

/** Checks whether the scan came from a browser with an active internal/dealer session without mutating cookies or delaying render. */
async function detectSignedInScanner(cookieList: CookieSnap[]): Promise<{ id: string; full_name: string; employee_code: string | null } | null> {
  const hasAuthCookie = cookieList.some((c) => c.name.startsWith('sb-') && c.name.includes('-auth-token'));
  if (!hasAuthCookie || !SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  try {
    const sb = createServerClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      cookies: {
        getAll: () => cookieList,
        setAll() {},
      },
    });
    const {
      data: { user },
    } = await sb.auth.getUser();
    if (!user?.id) return null;
    const { data: scanner } = await createAdminClient()
      .from('profiles')
      .select('id, full_name, employee_code, is_active, approval_status')
      .eq('id', user.id)
      .maybeSingle();
    if (!scanner || !scanner.is_active || scanner.approval_status !== 'APPROVED') return null;
    return { id: scanner.id, full_name: scanner.full_name, employee_code: scanner.employee_code };
  } catch {
    return null;
  }
}

/** Card roles: the same list `get_public_staff_card` answers for (owner and dealers have no public card). */
const CARD_ROLES = ['manager', 'sales_staff', 'warehouse_staff', 'accounts_staff', 'production_staff', 'marketing_staff', 'ops_staff'];

/**
 * The profile behind a card token, read with the service role on the server only (054: the public card function no longer
 * returns an internal id, so a stranger with a token never learns it).
 */
export async function profileIdForCardToken(token: string): Promise<string | null> {
  const clean = token.trim().toLowerCase();
  if (!CARD_TOKEN_RE.test(clean)) return null;
  const admin = createAdminClient();
  // Also resolve revoked/paused historical physical cards from staff_cards (061) so scanning a replaced card still alerts.
  const { data: cardRow, error: cardErr } = await admin.from('staff_cards').select('profile_id').eq('token', clean).maybeSingle();
  if (!cardErr && cardRow?.profile_id) {
    const { data: prof } = await admin.from('profiles').select('id').eq('id', cardRow.profile_id).in('role', CARD_ROLES).maybeSingle();
    return (prof?.id as string | undefined) ?? null;
  }
  const { data } = await admin.from('profiles').select('id').eq('id_card_token', clean).in('role', CARD_ROLES).maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

/**
 * Records a scan or action click into `public.staff_card_scans` using the service role.
 * Never throws: logging must never break or delay public card verification.
 */
export async function recordStaffCardScan({
  token,
  card,
  eventType,
  meta,
  cookieList,
}: {
  token: string;
  card: PublicStaffCard;
  eventType: CardScanEvent;
  meta: ScanMeta;
  cookieList: CookieSnap[];
}): Promise<void> {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  try {
    const admin = createAdminClient();
    const profileId = await profileIdForCardToken(token);
    if (!profileId) return;

    if (eventType === 'VIEW') {
      const since = new Date(Date.now() - VIEW_DEDUPE_MS).toISOString();
      const { data: recent } = await admin
        .from('staff_card_scans')
        .select('id')
        .eq('profile_id', profileId)
        .eq('visitor_hash', meta.visitorHash)
        .eq('event_type', 'VIEW')
        .gte('created_at', since)
        .limit(1)
        .maybeSingle();
      if (recent) return;
    }

    let employeeCode = card.employee_code ?? '';
    let fullName = card.status === 'ACTIVE' ? card.full_name : '';
    let organisation = card.organisation ?? null;

    if (!fullName || !employeeCode) {
      const { data: prof } = await admin
        .from('profiles')
        .select('full_name, employee_code, organisation')
        .eq('id', profileId)
        .maybeSingle();
      employeeCode = employeeCode || prof?.employee_code || 'UNKNOWN';
      fullName = fullName || prof?.full_name || 'Staff member';
      organisation = organisation ?? prof?.organisation ?? null;
    }

    const scanner = await detectSignedInScanner(cookieList);

    const { error } = await admin.from('staff_card_scans').insert({
      profile_id: profileId,
      employee_code: employeeCode,
      full_name: fullName,
      organisation,
      card_status: card.status,
      event_type: eventType,
      city: meta.city,
      region: meta.region,
      country: meta.country,
      device_label: meta.deviceLabel,
      visitor_hash: meta.visitorHash,
      scanner_profile_id: scanner?.id ?? null,
      scanner_name: scanner?.full_name ?? null,
      scanner_code: scanner?.employee_code ?? null,
    });
    if (error && error.code !== 'PGRST205') {
      console.error('[staff-card-scans] insert', error.code, error.message);
    }
  } catch (e) {
    console.error('[staff-card-scans]', e instanceof Error ? e.message : e);
  }
}

/** Captures request metadata synchronously before render completes, then logs `'VIEW'` non-blockingly via `after()`. */
export async function scheduleStaffCardView(resolved: ResolvedPublicStaffCard): Promise<void> {
  try {
    const [reqHeaders, cookieStore] = await Promise.all([headers(), cookies()]);
    const meta = extractScanMetadata(reqHeaders, 'GET');
    if (!meta) return;
    const cookieList = cookieStore.getAll().map(({ name, value }) => ({ name, value }));
    const token = resolved.token;
    after(async () => {
      await recordStaffCardScan({
        token,
        card: resolved.card,
        eventType: 'VIEW',
        meta,
        cookieList,
      });
    });
  } catch (e) {
    console.error('[staff-card-scans] schedule', e instanceof Error ? e.message : e);
  }
}

/** Lightweight role-scoped scan stats & latest revoked scan alert for `/admin/employees` and `/team`. */
export async function getCardScanSummary(): Promise<CardScanSummary | null> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('staff_card_scan_summary');
    if (error || !data) {
      if (error && error.code !== 'PGRST202') console.error('[staff-card-scans] summary', error.code, error.message);
      return null;
    }
    return data as CardScanSummary;
  } catch {
    return null;
  }
}

/** Role-scoped scan log rows for the caller's session. */
export async function listCardScans({ limit = 120, onlyRevoked = false }: { limit?: number; onlyRevoked?: boolean } = {}): Promise<{ scans: CardScanRow[]; error?: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('list_staff_card_scans', {
    p_limit: limit,
    p_only_revoked: onlyRevoked,
  });
  if (error) {
    if (error.code === 'PGRST202') return { scans: [], error: 'This feature is awaiting a system update. Contact technical support.' };
    return { scans: [], error: 'Unable to load the scan history.' };
  }
  return { scans: (data ?? []) as CardScanRow[] };
}
