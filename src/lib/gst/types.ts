// Shared (client + server) GST types and the ONE health-rating rule used by the live adapter, the mock and the UI.

export type GstHealth = 'HEALTHY' | 'CAUTION' | 'HIGH_RISK';
export type GstStatus = 'Active' | 'Cancelled' | 'Suspended' | 'Inactive';
/** UNKNOWN: filed, but the filing date could not be read (counts neither for nor against). */
export type FilingState = 'ON_TIME' | 'LATE' | 'MISSED' | 'UNKNOWN';

/** One month of returns, oldest first. `period` is YYYY-MM (the return period, not the filing date). */
export type MonthFiling = { period: string; gstr1: FilingState; gstr3b: FilingState };

export type GstProfile = {
  gstin: string;
  legalName: string | null;
  tradeName: string | null;
  status: GstStatus;
  address: string | null;
  stateCode: string;
  filings: MonthFiling[];
  health: GstHealth;
};

export type GstVerifyResult = { ok: true; cached: boolean; fetchedAt: string; profile: GstProfile } | { ok: false; error: string };

export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Sandbox/mock test GSTINs shown as a hint when GST_MOCK_MODE is on. All three pass the GSTIN format check. */
export const MOCK_TEST_GSTINS: { gstin: string; health: GstHealth; note: string }[] = [
  { gstin: '32AABCH1234A1Z5', health: 'HEALTHY', note: 'Active, 12 of 12 months filed on time' },
  { gstin: '32CAUTN1234A1Z5', health: 'CAUTION', note: 'Active, several late or missed returns' },
  { gstin: '32RISKY1234A1Z5', health: 'HIGH_RISK', note: 'Suspended, 4 months of returns missed' },
];

export const HEALTH_LABEL: Record<GstHealth | 'NOT_CHECKED', string> = {
  HEALTHY: 'Healthy',
  CAUTION: 'Caution',
  HIGH_RISK: 'High risk',
  NOT_CHECKED: 'Not checked',
};

/**
 * HIGH_RISK: not an active registration, or three or more consecutive months with a missed return.
 * CAUTION:   two or more late/missed returns in the 12 months, or any missed return in the last 3 months.
 * HEALTHY:   everything else (a single late return does not raise a flag).
 */
export function rateGstHealth(status: GstStatus, filings: MonthFiling[]): GstHealth {
  if (status !== 'Active') return 'HIGH_RISK';
  let run = 0;
  let longest = 0;
  for (const f of filings) {
    if (f.gstr1 === 'MISSED' || f.gstr3b === 'MISSED') run += 1;
    else run = 0;
    longest = Math.max(longest, run);
  }
  if (longest >= 3) return 'HIGH_RISK';
  const bad = (s: FilingState) => s === 'LATE' || s === 'MISSED';
  const problems = filings.reduce((n, f) => n + (bad(f.gstr1) ? 1 : 0) + (bad(f.gstr3b) ? 1 : 0), 0);
  const recentMissed = filings.slice(-3).some((f) => f.gstr1 === 'MISSED' || f.gstr3b === 'MISSED');
  if (problems >= 2 || recentMissed) return 'CAUTION';
  return 'HEALTHY';
}

/** Last 12 return periods ending last month, oldest first, e.g. ['2025-11', ..., '2026-10']. */
export function lastTwelvePeriods(now = new Date()): string[] {
  const out: string[] = [];
  for (let i = 12; i >= 1; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}
