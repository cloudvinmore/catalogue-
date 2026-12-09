// The dealer's enquiry list lives in this browser only (localStorage) and holds no price: product, colour, SKU, quantity.
// Client-safe. Cleared when a dealer signs in or out, so the next person on the phone starts empty.

export const ENQUIRY_KEY = 'indfurn_dealer_enquiry';
export const ENQUIRY_EVENT = 'indfurn:dealer-enquiry';
export const MAX_ENQUIRY_LINES = 20;
export const MAX_ENQUIRY_QTY = 999;

export type EnquiryLine = {
  productId: string;
  variantId: string | null;
  sku: string;
  name: string;
  colour: string | null;
  qty: number;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clampQty = (n: unknown) => Math.min(MAX_ENQUIRY_QTY, Math.max(1, Math.round(Number(n)) || 1));

/** Only the known fields come back out of storage, so nothing else (a price, say) can ride along. */
function toLine(x: unknown): EnquiryLine | null {
  if (!x || typeof x !== 'object') return null;
  const r = x as Record<string, unknown>;
  if (typeof r.productId !== 'string' || !UUID.test(r.productId)) return null;
  if (typeof r.sku !== 'string' || typeof r.name !== 'string') return null;
  return {
    productId: r.productId,
    variantId: typeof r.variantId === 'string' && UUID.test(r.variantId) ? r.variantId : null,
    sku: r.sku.slice(0, 60),
    name: r.name.slice(0, 160),
    colour: typeof r.colour === 'string' && r.colour ? r.colour.slice(0, 60) : null,
    qty: clampQty(r.qty),
  };
}

export const lineKey = (l: Pick<EnquiryLine, 'productId' | 'variantId'>) => `${l.productId}:${l.variantId ?? ''}`;

export function parseEnquiry(raw: string | null): EnquiryLine[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.map(toLine).filter((l): l is EnquiryLine => l !== null).slice(0, MAX_ENQUIRY_LINES);
  } catch {
    return [];
  }
}

export function readEnquiry(): EnquiryLine[] {
  try {
    return parseEnquiry(window.localStorage.getItem(ENQUIRY_KEY));
  } catch {
    return [];
  }
}

export function writeEnquiry(lines: EnquiryLine[]) {
  try {
    if (lines.length === 0) window.localStorage.removeItem(ENQUIRY_KEY);
    else window.localStorage.setItem(ENQUIRY_KEY, JSON.stringify(lines.slice(0, MAX_ENQUIRY_LINES)));
  } catch {
    /* storage blocked or full: the list simply does not persist */
  }
  window.dispatchEvent(new Event(ENQUIRY_EVENT));
}

/** Adds a line, or sets the quantity of the same product and colour. False when the list is full. */
export function addToEnquiry(line: EnquiryLine): boolean {
  const lines = readEnquiry();
  const at = lines.findIndex((l) => lineKey(l) === lineKey(line));
  const next = toLine(line);
  if (!next) return false;
  if (at >= 0) lines[at] = next;
  else if (lines.length >= MAX_ENQUIRY_LINES) return false;
  else lines.push(next);
  writeEnquiry(lines);
  return true;
}

export function clearEnquiry() {
  writeEnquiry([]);
}

/** For useSyncExternalStore: the raw string is the snapshot (stable between changes). */
export function subscribeEnquiry(onChange: () => void) {
  window.addEventListener(ENQUIRY_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(ENQUIRY_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}
export const enquirySnapshot = () => {
  try {
    return window.localStorage.getItem(ENQUIRY_KEY);
  } catch {
    return null;
  }
};
export const enquiryServerSnapshot = () => null;
