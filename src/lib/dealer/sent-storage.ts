// Enquiries this phone has sent on WhatsApp, so an emptied cart can be brought back or sent again. Lives in this browser only
// and holds no price: who it went to, when, and each line's product, colour, SKU and quantity. A record of what was sent,
// never an order status. Client-safe. Cleared when a dealer signs in or out, like the cart.
import { lineKey, MAX_ENQUIRY_LINES, parseEnquiry, type EnquiryLine } from '@/lib/dealer/enquiry-storage';

export const SENT_KEY = 'indfurn_dealer_sent_enquiries';
/** The message and number of the enquiry just sent, for "Open WhatsApp again". This tab only. */
const JUST_SENT_KEY = 'indfurn_dealer_just_sent';
export const SENT_EVENT = 'indfurn:dealer-sent';
export const MAX_SENT = 10;

export type SentEnquiry = {
  id: string;
  sentAt: string;
  recipientName: string | null;
  items: EnquiryLine[];
};

export type JustSent = { id: string; phone: string; text: string };

/** Only the known fields come back out of storage, as with the cart. */
function toSent(x: unknown): SentEnquiry | null {
  if (!x || typeof x !== 'object') return null;
  const r = x as Record<string, unknown>;
  if (typeof r.id !== 'string' || typeof r.sentAt !== 'string' || Number.isNaN(Date.parse(r.sentAt))) return null;
  const items = parseEnquiry(JSON.stringify(r.items ?? []));
  if (!items.length) return null;
  return { id: r.id, sentAt: r.sentAt, recipientName: typeof r.recipientName === 'string' && r.recipientName ? r.recipientName.slice(0, 120) : null, items };
}

export function parseSent(raw: string | null): SentEnquiry[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.map(toSent).filter((s): s is SentEnquiry => s !== null).slice(0, MAX_SENT);
  } catch {
    return [];
  }
}

export function parseJustSent(raw: string | null): JustSent | null {
  try {
    const r = JSON.parse(raw ?? 'null') as Record<string, unknown> | null;
    return r && typeof r.id === 'string' && typeof r.phone === 'string' && typeof r.text === 'string' ? { id: r.id, phone: r.phone, text: r.text } : null;
  } catch {
    return null;
  }
}

const changed = () => window.dispatchEvent(new Event(SENT_EVENT));

/**
 * Puts a sent enquiry at the top of the history. `justSent` also marks it as the one to confirm on screen; `replaces` drops
 * the older entry it was sent again from.
 */
export function recordSent(entry: SentEnquiry, { justSent, replaces }: { justSent?: Omit<JustSent, 'id'>; replaces?: string } = {}) {
  const next = toSent(entry);
  if (!next) return;
  try {
    const rest = parseSent(window.localStorage.getItem(SENT_KEY)).filter((s) => s.id !== next.id && s.id !== replaces);
    window.localStorage.setItem(SENT_KEY, JSON.stringify([next, ...rest].slice(0, MAX_SENT)));
    if (justSent) window.sessionStorage.setItem(JUST_SENT_KEY, JSON.stringify({ id: next.id, phone: justSent.phone, text: justSent.text }));
  } catch {
    /* storage blocked or full: nothing to show later */
  }
  changed();
}

export function dismissJustSent() {
  try {
    window.sessionStorage.removeItem(JUST_SENT_KEY);
  } catch {
    /* storage blocked */
  }
  changed();
}

export function clearSent() {
  try {
    window.localStorage.removeItem(SENT_KEY);
  } catch {
    /* storage blocked */
  }
  dismissJustSent();
}

/**
 * Puts sent lines back in the cart. A line already there keeps the larger quantity, so a second tap adds nothing and a
 * quantity raised since is not lowered. `left` counts the lines that did not fit.
 */
export function mergeIntoCart(cart: EnquiryLine[], items: EnquiryLine[]): { lines: EnquiryLine[]; left: number } {
  const lines = [...cart];
  let left = 0;
  for (const item of items) {
    const at = lines.findIndex((l) => lineKey(l) === lineKey(item));
    if (at >= 0) lines[at] = { ...lines[at], qty: Math.max(lines[at].qty, item.qty) };
    else if (lines.length < MAX_ENQUIRY_LINES) lines.push(item);
    else left++;
  }
  return { lines, left };
}

const read = (storage: () => Storage, key: string) => {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
};

/** For useSyncExternalStore: raw strings are the snapshots (stable between changes). */
export function subscribeSent(onChange: () => void) {
  window.addEventListener(SENT_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(SENT_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}
export const sentSnapshot = () => read(() => window.localStorage, SENT_KEY);
export const justSentSnapshot = () => read(() => window.sessionStorage, JUST_SENT_KEY);
export const sentServerSnapshot = () => null;
