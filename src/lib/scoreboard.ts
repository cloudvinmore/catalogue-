import 'server-only';
import { sanitizeSearch } from '@/lib/products';
import { createClient } from '@/lib/supabase/server';

/*
 * The owner's expo scoreboard and dealer-price audit log (migration 026). Callers run requireRole(['super_admin']) first;
 * the database refuses everyone else again (get_expo_scoreboard raises 42501, the audit table's only policy is the owner's).
 */

export type ScoreSummary = {
  totalVisits: number;
  showroomVisits: number;
  phoneVisits: number;
  expoVisits: number;
  fieldVisits: number;
  quotationsCount: number;
  lockedPiCount: number;
  lockedPiValue: number;
  pendingStockPings: number;
};
export type ScoreStaff = { staffId: string; employeeCode: string | null; fullName: string; visitsCount: number; quotationsCount: number; lockedPiCount: number; lockedPiValue: number };
export type ScoreProduct = { productId: string; name: string; sku: string; brand: string; viewsCount: number; quotedQty: number };
export type Scoreboard = { date: string; summary: ScoreSummary; leaderboard: ScoreStaff[]; topProducts: ScoreProduct[] };

const IST_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Today and yesterday in India, as YYYY-MM-DD. */
export function istDays(now = Date.now()): { today: string; yesterday: string } {
  return { today: IST_DAY.format(now), yesterday: IST_DAY.format(now - 86_400_000) };
}

/** A real calendar date from the address bar, or null. */
export function parseDay(value: string | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value ? value : null;
}

/** Null = it could not be read (the page says so). */
export async function getScoreboard(date: string): Promise<Scoreboard | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_expo_scoreboard', { p_date: date });
  if (error || !data) {
    console.error('[scoreboard]', error?.code, error?.message);
    return null;
  }
  return data as Scoreboard;
}

export const AUDIT_ACTIONS = ['SWITCH_B2B_MODE', 'VIEW_DP_PRODUCT'] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
export const AUDIT_ACTION_LABEL: Record<AuditAction, string> = { SWITCH_B2B_MODE: 'Switched to B2B prices', VIEW_DP_PRODUCT: 'Viewed dealer price' };

export type AuditRow = { id: number; actorCode: string; actorName: string; action: AuditAction; customerName: string | null; productSku: string | null; createdAt: string };
export type AuditFilters = { q?: string; action?: string; date?: string; /** Keyset: only entries older than this id. */ before?: string };

const PAGE = 50;

/** Newest first, 50 at a time. Null = it could not be read. */
export async function listPriceAudit(f: AuditFilters): Promise<{ rows: AuditRow[]; next: number | null } | null> {
  const supabase = await createClient();
  let query = supabase
    .from('price_audit_logs')
    .select('id, actor_code, actor_name, action, customer_name, product_sku, created_at')
    .order('id', { ascending: false })
    .limit(PAGE + 1);
  const term = sanitizeSearch(f.q);
  if (term) query = query.or(['actor_name', 'actor_code', 'customer_name', 'product_sku'].map((c) => `${c}.ilike.%${term}%`).join(','));
  if ((AUDIT_ACTIONS as readonly string[]).includes(f.action ?? '')) query = query.eq('action', f.action!);
  const day = parseDay(f.date);
  if (day) {
    const from = new Date(`${day}T00:00:00+05:30`);
    query = query.gte('created_at', from.toISOString()).lt('created_at', new Date(from.getTime() + 86_400_000).toISOString());
  }
  const before = Number(f.before);
  if (Number.isSafeInteger(before) && before > 0) query = query.lt('id', before);

  const { data, error } = await query;
  if (error) {
    console.error('[price-audit]', error.code, error.message);
    return null;
  }
  const rows = (data ?? []).slice(0, PAGE).map(
    (r): AuditRow => ({
      id: Number(r.id),
      actorCode: r.actor_code as string,
      actorName: r.actor_name as string,
      action: r.action as AuditAction,
      customerName: (r.customer_name as string | null) ?? null,
      productSku: (r.product_sku as string | null) ?? null,
      createdAt: r.created_at as string,
    }),
  );
  return { rows, next: (data ?? []).length > PAGE ? rows[rows.length - 1].id : null };
}
