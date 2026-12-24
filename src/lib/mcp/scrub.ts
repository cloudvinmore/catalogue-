import { assertPriceFree } from '@/lib/price-guard';

/*
 * assertPriceFree looks at key names. What people type into a name, a spec or a complaint is free text, so every value that leaves
 * /api/mcp is cleaned here first (an amount, a phone number, a GSTIN or an email address is taken out) and checked again at the end.
 */
const AMOUNT = String.raw`\d[\d,]*(?:\.\d+)?`;
const MONEY = new RegExp(
  String.raw`₹\s*(?:${AMOUNT})?(?:\s*\/-)?|\b(?:rs|inr)\b\.?\s*:?\s*${AMOUNT}(?:\s*\/-)?|\b${AMOUNT}\s*\/-|\b(?:mrp|dp|srp|price|cost)\b\s*[:=@-]?\s*(?:rs\.?|inr)?\s*${AMOUNT}`,
  'gi',
);
const GSTIN = /\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b/gi;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
/** An Indian mobile on its own. Digits inside an id or a code (letters, digits or a dash on either side) are not one. */
const MOBILE = /(?<![\w-])(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?![\w-])/g;

const REMOVED = '[removed]';

export const scrubText = (text: string): string =>
  text.replace(EMAIL, REMOVED).replace(GSTIN, REMOVED).replace(MONEY, REMOVED).replace(MOBILE, REMOVED).replace(/\s+/g, ' ').trim();

export const scrubOrNull = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? scrubText(value) : null);

const has = (pattern: RegExp, text: string) => new RegExp(pattern.source, pattern.flags.replace('g', '')).test(text);

/** Fields that hold a code or an id of ours: long digit runs are theirs to have. An amount is refused there too. */
const CODES = new Set(['product_id', 'sku_code', 'variant_sku', 'ticket_no']);

function walk(value: unknown, path: string, key: string): void {
  if (typeof value === 'string') {
    if (has(MONEY, value)) throw new Error(`An amount at ${path} must not leave /api/mcp`);
    if (!CODES.has(key) && (has(MOBILE, value) || has(GSTIN, value) || has(EMAIL, value))) throw new Error(`Contact details at ${path} must not leave /api/mcp`);
  } else if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${path}[${i}]`, key));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`, k);
}

/** The last gate before a reply is written: no price key, and no amount or contact detail in any text. Fails closed. */
export function assertSafePayload<T>(value: T, path = 'mcp'): T {
  assertPriceFree(value, path);
  walk(value, path, '');
  return value;
}
