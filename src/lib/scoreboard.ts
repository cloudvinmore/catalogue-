import 'server-only';
import { SEGMENTS, SESSION_BRANDS, type Segment, type SessionBrand } from '@/lib/customer-shared';
import { istDayEnd, istDayStart } from '@/lib/ist-date';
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

export type DaySplit = {
  segments: Record<Segment, number>;
  brands: Record<SessionBrand, number>;
  /** Open follow-ups due the day after `date`. */
  followUpsNextDay: number;
};

/** Every day from `from` to `to`, both included. */
export const daysBetween = (from: string, to: string): string[] => {
  const days: string[] = [];
  for (let day = from; day <= to; day = nextDay(day)) days.push(day);
  return days;
};

/** Reads daily scoreboards in small parallel batches so a full month never floods Supabase with 31 concurrent RPCs. */
async function loadDayBoards(days: string[]): Promise<(Scoreboard | null)[]> {
  const out: (Scoreboard | null)[] = [];
  for (let i = 0; i < days.length; i += 7) {
    const chunk = await Promise.all(days.slice(i, i + 7).map(getScoreboard));
    out.push(...chunk);
    if (chunk.some((b) => !b)) return out;
  }
  return out;
}

/**
 * Several days as one board. The RPC answers one day, so visits, quotations and each person's figures are added up; the
 * products are counted over the whole range instead, because adding up each day's top eight would miss some.
 */
export async function getRangeBoard(days: string[]): Promise<Scoreboard | null> {
  if (!days.length) return null;
  const [boards, topProducts] = await Promise.all([loadDayBoards(days), getRangeProducts(days[0], days[days.length - 1])]);
  if (!topProducts || boards.some((b) => !b)) return null;
  const all = boards as Scoreboard[];
  const summary = { ...all[0].summary };
  for (const board of all.slice(1)) for (const key of Object.keys(summary) as (keyof ScoreSummary)[]) summary[key] += board.summary[key];
  const people = new Map<string, ScoreStaff>();
  for (const row of all.flatMap((b) => b.leaderboard)) {
    const seen = people.get(row.staffId);
    if (!seen) people.set(row.staffId, { ...row });
    else {
      seen.visitsCount += row.visitsCount;
      seen.quotationsCount += row.quotationsCount;
    }
  }
  const leaderboard = [...people.values()].sort((a, b) => b.visitsCount - a.visitsCount || b.quotationsCount - a.quotationsCount || a.fullName.localeCompare(b.fullName));
  return { date: days[days.length - 1], summary, leaderboard, topProducts };
}

const BLOCK = 1000;

/** The eight most quoted, then most viewed, products of a range: the same order as one day's board. No amount is selected. */
async function getRangeProducts(first: string, last: string): Promise<ScoreProduct[] | null> {
  const supabase = await createClient();
  const from = istDayStart(first);
  const to = istDayEnd(last);
  const totals = new Map<string, { views: number; qty: number }>();
  const add = (id: string, views: number, qty: number) => {
    const total = totals.get(id) ?? { views: 0, qty: 0 };
    totals.set(id, { views: total.views + views, qty: total.qty + qty });
  };

  for (let start = 0; ; start += BLOCK) {
    const { data, error } = await supabase
      .from('customer_visits')
      .select('interested_product_ids')
      .gte('visited_at', from)
      .lt('visited_at', to)
      .order('id')
      .range(start, start + BLOCK - 1);
    if (error) {
      console.error('[scoreboard] views', error.code, error.message);
      return null;
    }
    for (const row of data ?? []) for (const id of (row.interested_product_ids as string[] | null) ?? []) add(id, 1, 0);
    if ((data ?? []).length < BLOCK) break;
  }

  for (let start = 0; ; start += BLOCK) {
    const { data, error } = await supabase
      .from('orders_quotes')
      .select('items:order_items(product_id, requested_qty, verified_qty)')
      .eq('doc_type', 'QUOTATION')
      .neq('status', 'CANCELLED')
      .or(`and(quoted_at.gte.${from},quoted_at.lt.${to}),and(quoted_at.is.null,updated_at.gte.${from},updated_at.lt.${to})`)
      .order('id')
      .range(start, start + BLOCK - 1);
    if (error) {
      console.error('[scoreboard] quoted', error.code, error.message);
      return null;
    }
    const orders = (data ?? []) as unknown as { items: { product_id: string | null; requested_qty: number; verified_qty: number | null }[] }[];
    for (const item of orders.flatMap((o) => o.items)) if (item.product_id) add(item.product_id, 0, Number(item.verified_qty ?? item.requested_qty));
    if (orders.length < BLOCK) break;
  }

  if (!totals.size) return [];
  const ids = [...totals.keys()];
  const rows: ScoreProduct[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase.from('products_public').select('id, name, sku_code, brand').in('id', ids.slice(i, i + 100));
    if (error) {
      console.error('[scoreboard] products', error.code, error.message);
      return null;
    }
    for (const p of data ?? []) {
      const total = totals.get(p.id as string)!;
      rows.push({ productId: p.id as string, name: p.name as string, sku: p.sku_code as string, brand: p.brand as string, viewsCount: total.views, quotedQty: total.qty });
    }
  }
  return rows.sort((a, b) => b.quotedQty - a.quotedQty || b.viewsCount - a.viewsCount || a.name.localeCompare(b.name)).slice(0, 8);
}

const nextDay = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * The IST days' visits by customer type and by catalogue shown, plus the follow-ups due the day after the last one. Counts only: no name or
 * number is selected. The owner's session, so RLS applies. Null = it could not be read.
 */
export async function getDaySplit(date: string, last = date): Promise<DaySplit | null> {
  const supabase = await createClient();
  const from = new Date(istDayStart(date));
  const to = new Date(istDayEnd(last));
  const segments = Object.fromEntries(SEGMENTS.map((s) => [s, 0])) as DaySplit['segments'];
  const brands = Object.fromEntries(SESSION_BRANDS.map((b) => [b, 0])) as DaySplit['brands'];

  const followUps = supabase.from('customer_followups').select('id', { count: 'exact', head: true }).eq('status', 'OPEN').eq('due_date', nextDay(last));

  // A busy expo day can pass PostgREST's row limit: read it in blocks.
  for (let start = 0; ; start += BLOCK) {
    const { data, error } = await supabase
      .from('customer_visits')
      .select('brand_presented, customer:customers(segment)')
      .gte('visited_at', from.toISOString())
      .lt('visited_at', to.toISOString())
      .order('id')
      .range(start, start + BLOCK - 1);
    if (error) {
      console.error('[scoreboard] split', error.code, error.message);
      return null;
    }
    const rows = (data ?? []) as unknown as { brand_presented: SessionBrand | null; customer: { segment: Segment } | null }[];
    for (const row of rows) {
      if (row.customer) segments[row.customer.segment] += 1;
      if (row.brand_presented && row.brand_presented in brands) brands[row.brand_presented] += 1;
    }
    if (rows.length < BLOCK) break;
  }

  const { count, error } = await followUps;
  if (error) {
    console.error('[scoreboard] follow-ups', error.code, error.message);
    return null;
  }
  return { segments, brands, followUpsNextDay: count ?? 0 };
}

export const AUDIT_ACTIONS = ['SWITCH_B2B_MODE', 'VIEW_DP_PRODUCT'] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
export const AUDIT_ACTION_LABEL: Record<AuditAction, string> = { SWITCH_B2B_MODE: 'Switched to dealer prices', VIEW_DP_PRODUCT: 'Opened a product with dealer price' };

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
