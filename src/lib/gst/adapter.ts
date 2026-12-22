import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { mockGstProfile } from './mock';
import { lastTwelvePeriods, rateGstHealth, type FilingState, type GstProfile, type GstStatus, type MonthFiling } from './types';

/**
 * GST health provider adapter + 30-day cache.
 *   GST_MOCK_MODE=true (default)  deterministic mock profiles, no network
 *   GST_MOCK_MODE=false           Sandbox.co.in GSP (GST_API_BASE_URL / GST_API_KEY / GST_API_SECRET)
 * Results are cached in public.gst_cache for 30 days (service role only; sales/admin reach it through /api/gst/verify).
 * NOTE: the Sandbox endpoints and field names below follow their public GSTIN-search and return-tracker APIs and must be
 * confirmed against live credentials before go-live; everything provider-specific lives in this file.
 */

export const isGstMockMode = () => (process.env.GST_MOCK_MODE ?? 'true').toLowerCase() !== 'false';

/**
 * A deployed build without a real provider: test mode (the mock invents firm names and addresses) or missing keys. Nothing is
 * looked up, shown or saved until GST_MOCK_MODE=false and both keys are set. `npm run dev` keeps the test lookup.
 */
export const isGstLookupOff = () =>
  process.env.NODE_ENV === 'production' && (isGstMockMode() || !process.env.GST_API_KEY || !process.env.GST_API_SECRET);

export class GstProviderError extends Error {}

type SandboxEnvelope<T> = { code?: number; message?: string; data?: { data?: T } | T };
const unwrap = <T>(body: SandboxEnvelope<T>): T | undefined => {
  const d = body.data as { data?: T } | T | undefined;
  return d && typeof d === 'object' && 'data' in (d as object) ? (d as { data?: T }).data : (d as T | undefined);
};

let token: { value: string; until: number } | null = null;

async function sandboxToken(base: string, key: string, secret: string): Promise<string> {
  if (token && token.until > Date.now()) return token.value;
  const res = await fetch(`${base}/authenticate`, { method: 'POST', headers: { 'x-api-key': key, 'x-api-secret': secret, 'x-api-version': '1.0' }, signal: AbortSignal.timeout(15_000) });
  const body = (await res.json().catch(() => ({}))) as { data?: { access_token?: string }; access_token?: string };
  const value = body.data?.access_token ?? body.access_token;
  if (!res.ok || !value) throw new GstProviderError('GST provider sign-in failed.');
  token = { value, until: Date.now() + 20 * 3600_000 };
  return value;
}

const dueDay = (rtn: 'GSTR1' | 'GSTR3B') => (rtn === 'GSTR1' ? 11 : 20);

/** "092025" + "11-10-2025" -> state against the 11th (GSTR-1) / 20th (GSTR-3B) due date of the following month. */
function filingState(rtn: 'GSTR1' | 'GSTR3B', retPeriod: string, filedOn: string | undefined): FilingState {
  if (!filedOn) return 'MISSED';
  const m = /^(\d{2})(\d{4})$/.exec(retPeriod);
  const [d, mo, y] = filedOn.split(/[-/]/).map(Number);
  // a filing date that cannot be read is not evidence either way (QA P1-16)
  if (!m || !d || !mo || !y) return 'UNKNOWN';
  const due = Date.UTC(Number(m[2]), Number(m[1]), dueDay(rtn)); // month index = return month => next calendar month
  return Date.UTC(y, mo - 1, d) <= due ? 'ON_TIME' : 'LATE';
}

async function fetchSandbox(gstin: string, retried = false): Promise<GstProfile> {
  const base = (process.env.GST_API_BASE_URL ?? 'https://api.sandbox.co.in').replace(/\/+$/, '');
  const key = process.env.GST_API_KEY;
  const secret = process.env.GST_API_SECRET;
  if (!key || !secret) throw new GstProviderError('GST provider is not configured (GST_API_KEY / GST_API_SECRET).');
  const access = await sandboxToken(base, key, secret);
  const headers = { Authorization: access, 'x-api-key': key, 'x-api-version': '1.0', 'content-type': 'application/json' };

  const searchRes = await fetch(`${base}/gst/compliance/public/gstin/search`, { method: 'POST', headers, body: JSON.stringify({ gstin }), signal: AbortSignal.timeout(20_000) });
  const search = (await searchRes.json().catch(() => ({}))) as SandboxEnvelope<Record<string, unknown>>;
  const info = unwrap(search);
  // an expired or revoked sign-in: forget the held token and sign in once more
  if ((searchRes.status === 401 || searchRes.status === 403) && !retried) {
    token = null;
    return fetchSandbox(gstin, true);
  }
  if (!searchRes.ok || !info) throw new GstProviderError(searchRes.status === 404 ? 'No GST registration found for this GSTIN.' : 'GST provider could not look up this GSTIN.');

  const stsRaw = String(info.sts ?? '').toLowerCase();
  const status: GstStatus = stsRaw.startsWith('active') ? 'Active' : stsRaw.startsWith('cancel') ? 'Cancelled' : stsRaw.startsWith('susp') ? 'Suspended' : 'Inactive';
  const pradr = (info.pradr as { adr?: string } | undefined)?.adr ?? null;

  // Return tracker: current and previous financial year, GSTR-1 and GSTR-3B.
  const now = new Date();
  const fyStart = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const fys = [fyStart - 1, fyStart].map((y) => `${y}-${String(y + 1).slice(2)}`);
  const filed = new Map<string, string | undefined>(); // `${rtn}:${MMYYYY}` -> filed-on date
  for (const fy of fys) {
    const res = await fetch(`${base}/gst/compliance/public/gstrs/track?gstin=${gstin}&financial_year=${fy}`, { headers, signal: AbortSignal.timeout(20_000) });
    // A year that did not load would read as 12 missed returns and be cached as High risk for 30 days: give up instead,
    // nothing is rated or saved, and the next lookup asks again (QA P1-16).
    if (res.status === 401 || res.status === 403) token = null;
    if (!res.ok) throw new GstProviderError('GST returns could not be read right now. Try again in a few minutes.');
    const body = (await res.json().catch(() => ({}))) as SandboxEnvelope<{ EFiledlist?: { rtntype?: string; ret_prd?: string; dof?: string; status?: string }[] }>;
    for (const e of unwrap(body)?.EFiledlist ?? []) {
      if ((e.rtntype === 'GSTR1' || e.rtntype === 'GSTR3B') && e.ret_prd && /filed/i.test(e.status ?? 'Filed')) filed.set(`${e.rtntype}:${e.ret_prd}`, e.dof);
    }
  }
  const filings: MonthFiling[] = lastTwelvePeriods(now).map((period) => {
    const [y, m] = period.split('-');
    const rp = `${m}${y}`;
    return { period, gstr1: filingState('GSTR1', rp, filed.get(`GSTR1:${rp}`)), gstr3b: filingState('GSTR3B', rp, filed.get(`GSTR3B:${rp}`)) };
  });

  return {
    gstin,
    legalName: (info.lgnm as string | undefined) ?? null,
    tradeName: (info.tradeNam as string | undefined) ?? null,
    status,
    address: pradr,
    stateCode: gstin.slice(0, 2),
    filings,
    health: rateGstHealth(status, filings),
  };
}

type CacheRow = {
  gstin: string;
  legal_name: string | null;
  trade_name: string | null;
  status: string | null;
  address: string | null;
  filing_history: MonthFiling[];
  health_rating: GstProfile['health'] | null;
  raw_response: { source?: string } | null;
  fetched_at: string;
  expires_at: string;
};

/** A cached test answer is never served once real keys are connected. */
const usable = (r: CacheRow) => isGstMockMode() || r.raw_response?.source !== 'mock';

const fromCache = (r: CacheRow): GstProfile => ({
  gstin: r.gstin,
  legalName: r.legal_name,
  tradeName: r.trade_name,
  status: (r.status as GstStatus) ?? 'Active',
  address: r.address,
  stateCode: r.gstin.slice(0, 2),
  filings: r.filing_history ?? [],
  health: r.health_rating ?? rateGstHealth((r.status as GstStatus) ?? 'Active', r.filing_history ?? []),
});

/**
 * Cache first (unexpired row => returned at once, cached: true); otherwise ask the provider (or the mock) and upsert for 30 days.
 * Call only after the caller was authorised (sales/admin): it uses the service role to reach gst_cache.
 */
export async function getGstProfile(gstin: string, opts: { refresh?: boolean } = {}): Promise<{ cached: boolean; fetchedAt: string; profile: GstProfile }> {
  if (isGstLookupOff()) throw new GstProviderError('GST verification is unavailable.');
  const admin = createAdminClient();
  if (!opts.refresh) {
    const { data } = await admin.from('gst_cache').select('*').eq('gstin', gstin).gt('expires_at', new Date().toISOString()).maybeSingle();
    if (data && usable(data as CacheRow)) return { cached: true, fetchedAt: (data as CacheRow).fetched_at, profile: fromCache(data as CacheRow) };
  }

  const profile = isGstMockMode() ? mockGstProfile(gstin) : await fetchSandbox(gstin);
  const now = new Date();
  const { error } = await admin.from('gst_cache').upsert(
    {
      gstin,
      legal_name: profile.legalName,
      trade_name: profile.tradeName,
      status: profile.status,
      address: profile.address,
      filing_history: profile.filings,
      health_rating: profile.health,
      raw_response: { source: isGstMockMode() ? 'mock' : 'sandbox.co.in' },
      fetched_at: now.toISOString(),
      expires_at: new Date(now.getTime() + 30 * 24 * 3600_000).toISOString(),
    },
    { onConflict: 'gstin' },
  );
  if (error) throw new GstProviderError('Could not save the GST result.');
  return { cached: false, fetchedAt: now.toISOString(), profile };
}

/** Cached profile (even if expired) for display; never calls the provider. */
export async function peekGstProfile(gstin: string): Promise<{ profile: GstProfile; fetchedAt: string; expired: boolean } | null> {
  if (isGstLookupOff()) return null;
  const { data } = await createAdminClient().from('gst_cache').select('*').eq('gstin', gstin).maybeSingle();
  if (!data) return null;
  const row = data as CacheRow;
  if (!usable(row)) return null;
  return { profile: fromCache(row), fetchedAt: row.fetched_at, expired: new Date(row.expires_at).getTime() <= Date.now() };
}
