/**
 * The last step of a product search that found nothing: match the typed words against names, categories, brands and codes with a
 * small edit distance, so "veslla", "chare" and "dinnig" still find VESLA, the chairs and the dining sets. Pure text; the caller
 * decides which products are in the pool (permission, brand lock, the dealer's own catalogue) and re-reads whatever matches.
 */
import { formatBrandLabel } from '@/lib/catalogue-shared';
import type { Brand } from '@/lib/types';

export type FuzzyCandidate = { id: string; sku_code: string; name: string; brand: Brand; categories?: string[] | null };

const tokens = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Optimal string alignment distance: insert, delete, substitute, or swap two neighbours. Stops caring beyond `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, before[j - 2] + 1);
      row.push(d);
    }
    before = prev;
    prev = row;
  }
  return Math.min(prev[b.length], max + 1);
}

/** How many slips a word of this length may hold. */
const allowance = (length: number) => (length < 3 ? 0 : length < 5 ? 1 : length < 8 ? 2 : 3);

/** How far one typed word is from one catalogue word, or null when they are not the same word. */
function wordCost(typed: string, word: string): number | null {
  if (word.startsWith(typed)) return 0;
  // Numbers and codes are exact or nothing: "104" is not a slip for "105".
  if (/\d/.test(typed)) return null;
  const max = allowance(typed.length);
  if (!max) return null;
  let best = editDistance(typed, word, max);
  // A word still being typed ("dinni") is measured against the start of the longer one.
  if (word.length > typed.length) best = Math.min(best, editDistance(typed, word.slice(0, typed.length), max) + 0.5);
  if (best > max) return null;
  // Two or more slips only count when the word starts the same way, or short words match almost anything.
  if (best >= 2 && typed[0] !== word[0]) return null;
  return best;
}

/** Ids of the closest products, best first. Every typed word must be close to some word of the product. */
export function closestIds(term: string, pool: readonly FuzzyCandidate[], limit: number): string[] {
  const typed = tokens(term).slice(0, 5);
  if (!typed.length || typed.join('').length < 3) return [];
  const scored: { id: string; name: string; score: number }[] = [];
  for (const p of pool) {
    const words = tokens([p.name, ...(p.categories ?? []), formatBrandLabel(p.brand), p.sku_code].join(' '));
    let score = 0;
    for (const t of typed) {
      let best: number | null = null;
      for (const w of words) {
        const cost = wordCost(t, w);
        if (cost !== null && (best === null || cost < best)) best = cost;
        if (best === 0) break;
      }
      if (best === null) {
        score = -1;
        break;
      }
      score += best / t.length;
    }
    if (score >= 0) scored.push({ id: p.id, name: p.name, score });
  }
  return scored
    .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map((s) => s.id);
}

/*
 * The text of each person's pool, kept in memory for two minutes: someone typing "dinnig" sends several searches that all miss,
 * and they should cost one read. Keyed by the signed-in person and their brand scope, and used only to pick ids: the products
 * themselves are read again, so one that was unpublished a minute ago does not come back.
 */
const POOL_TTL_MS = 120_000;
const MAX_POOLS = 100;
const pools = new Map<string, { at: number; rows: FuzzyCandidate[] }>();

export async function cachedPool(key: string, load: () => Promise<FuzzyCandidate[] | null>): Promise<FuzzyCandidate[]> {
  const now = Date.now();
  const hit = pools.get(key);
  if (hit && now - hit.at < POOL_TTL_MS) return hit.rows;
  const rows = await load();
  if (!rows) return [];
  if (pools.size >= MAX_POOLS) pools.clear();
  pools.set(key, { at: now, rows });
  return rows;
}
