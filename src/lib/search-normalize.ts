/**
 * Forgiving search input for tablets and phones (client-safe, no imports). Used by the product search (server), and by the
 * customer, phone-order and claim searches before a request goes out.
 */

/** Fancy dashes -> "-", repeated spaces collapsed, ends trimmed. Case is left to the caller (ilike / upper-case SKUs). */
export function tidySearch(raw: string | undefined | null): string {
  return (raw ?? '')
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/** One lower-case string to filter a loaded list row by. */
export const searchKey = (fields: (string | null | undefined)[]) => tidySearch(fields.filter(Boolean).join(' ')).toLowerCase();

/** The words of an in-page filter. Empty = no filter. */
export const searchWords = (raw: string) => tidySearch(raw).toLowerCase().split(' ').filter(Boolean);

/** Every word must appear somewhere, so "alexa black" finds the Alexa chair that comes in black. */
export const matchesWords = (key: string, words: string[]) => words.every((w) => key.includes(w));

/**
 * A second try when a product search finds nothing: "GN CAF ALEXA" -> "GN-CAF-ALEXA" (a SKU typed with spaces), "sofa-set" ->
 * "sofa set" (words joined by hyphens). Null when there is no sensible alternative.
 */
export function alternateSearch(term: string): string | null {
  if (term.includes('-')) {
    const words = term.replace(/-+/g, ' ').replace(/\s+/g, ' ').trim();
    return words && words !== term ? words : null;
  }
  const tokens = term.split(' ').filter(Boolean);
  if (tokens.length > 1 && tokens.every((t) => /^[a-z0-9]{1,8}$/i.test(t))) return tokens.join('-');
  return null;
}

/**
 * A typed mobile in any common shape ("+91 98470 12345", "098470-12345", "98470 12345") -> 10 digits, or null when it is not one.
 * Mirrors normalizePhone in validation/employee.ts for the cases a search box sees.
 */
export function mobileDigits(raw: string): string | null {
  const digits = raw.replace(/[^0-9]/g, '');
  const ten = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : digits;
  return /^[6-9][0-9]{9}$/.test(ten) ? ten : null;
}

/** True when the text is mostly a phone number (digits, spaces, +, -, brackets), so it should be searched as one. */
export const looksLikeMobile = (raw: string) => /^[+()\d\s-]{8,}$/.test(raw.trim());

/** GSTIN typed with spaces or lower case -> 15 upper-case characters, or null. */
export function gstinCompact(raw: string): string | null {
  const v = raw.replace(/\s+/g, '').toUpperCase();
  return /^[0-9]{2}[A-Z0-9]{13}$/.test(v) ? v : null;
}

/**
 * PostgREST filter for a product search (staff and dealer): every word must appear in search_text, OR the product has a
 * matching colour. `term` must already be sanitised (sanitizeSearch).
 */
export function searchFilter(term: string, variantProductIds: string[]) {
  const words = term.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
  const all = words.map((w) => `search_text.ilike.%${w}%`).join(',');
  const textClause = words.length > 1 ? `and(${all})` : all;
  return variantProductIds.length ? `${textClause},id.in.(${[...new Set(variantProductIds)].join(',')})` : textClause;
}
