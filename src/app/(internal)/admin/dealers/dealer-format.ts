import { DEALER_BRANDS, PRICE_POLICY_LABEL, type DealerRecord, type DealerStatus, type PricePolicy } from '@/lib/dealer/shared';
import { OFFLINE_ERROR } from '@/lib/net-action';

/** The wording of /admin/dealers rows and the Manage dialog, in one place (pure, no price figures: a policy name only). */

export type DealerBrandingMap = Record<string, { logoUrl: string | null; city: string | null }>;

export const when = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
export const day = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

export const OFFLINE = { ok: false as const, error: OFFLINE_ERROR };

export const STATUS_DOT: Record<DealerStatus, string> = { PENDING: 'bg-accent', ACTIVE: 'bg-ok', SUSPENDED: 'bg-muted', REVOKED: 'bg-danger' };

/** Formats a 10-digit Indian mobile number as people read it ("98470 12345", DESIGN.md); preserves other inputs trimmed. */
export function formatDealerPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  const local = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : digits;
  if (local.length === 10) return `${local.slice(0, 5)} ${local.slice(5)}`;
  return raw.trim() || null;
}

/** Strips trailing zeros on numeric markup values ("12.00" -> "12", "12.50" -> "12.5"). */
function cleanMarkup(pct: number | null | undefined): string | null {
  if (pct == null || !Number.isFinite(Number(pct))) return null;
  return String(Number(Number(pct).toFixed(2)));
}

/** Calm short tier readout for business cards and detail headers ("DP", "MRP", "SRP", "DP + 12%", "No price"). */
export function priceTierBadge(d: Pick<DealerRecord, 'pricing'>): { label: string; basis: string; priced: boolean } {
  const policy: PricePolicy = d.pricing?.policy ?? 'NO_PRICE';
  if (policy === 'NO_PRICE') return { label: 'No price', basis: 'Hidden', priced: false };
  if (policy === 'DP') return { label: 'DP', basis: 'Dealer price · + GST', priced: true };
  if (policy === 'MRP') return { label: 'MRP', basis: 'GST included', priced: true };
  if (policy === 'SRP') return { label: 'SRP', basis: 'GST included', priced: true };
  const pct = cleanMarkup(d.pricing?.markup_pct);
  return { label: pct ? `DP + ${pct}%` : 'DP + Markup', basis: '+ GST', priced: true };
}

/** Descriptive single-line summary used in Settings rows ("Dealer price (+ GST)", "MRP (GST included)", "No price"). */
export function priceSummary(d: Pick<DealerRecord, 'pricing'>): string {
  const policy = d.pricing?.policy ?? 'NO_PRICE';
  if (policy === 'NO_PRICE') return 'No price';
  if (policy === 'DP') return 'DP (+ GST)';
  if (policy === 'MARKUP') {
    const pct = cleanMarkup(d.pricing?.markup_pct);
    return pct ? `DP + ${pct}% (+ GST)` : 'DP + Markup (+ GST)';
  }
  return PRICE_POLICY_LABEL[policy].replace('GST incl.', 'GST included');
}

/** Concise descriptions for the tactile radio-card price selector. */
export const PRICE_POLICY_CARD: Record<PricePolicy, { short: string; name: string; basis: string }> = {
  NO_PRICE: { short: 'No price', name: 'No price', basis: 'Catalogue photos and specs only' },
  MRP: { short: 'MRP', name: 'Maximum retail price', basis: 'GST included' },
  SRP: { short: 'SRP', name: 'Suggested retail price', basis: 'GST included' },
  DP: { short: 'DP', name: 'Dealer price', basis: '+ GST · Owner only' },
  MARKUP: { short: 'DP + Markup', name: 'Dealer price plus markup', basis: '+ GST' },
};

/** Team logins that hold a seat: everyone except a rejected request. */
export const seatsUsed = (d: Pick<DealerRecord, 'staff'>) => (d.staff ?? []).filter((s) => s.approval_status !== 'REJECTED').length;

export const brandLabels = (d: Pick<DealerRecord, 'allowed_brands'>) => DEALER_BRANDS.filter((b) => d.allowed_brands.includes(b.value)).map((b) => b.label);

/** The phone state in plain words. */
export function deviceState(d: Pick<DealerRecord, 'owner' | 'status'>): { label: string; linked: boolean } {
  const device = d.owner?.device ?? null;
  if (!device) return { label: 'Not linked', linked: false };
  if (d.status === 'ACTIVE' && !d.owner?.activated_at) return { label: 'Not activated', linked: false };
  return { label: 'Phone linked', linked: true };
}

/** A live firm (approved once, not revoked) that has nobody looking after it. */
export const needsSalesperson = (d: Pick<DealerRecord, 'status' | 'salesperson_id'>) => (d.status === 'ACTIVE' || d.status === 'SUSPENDED') && !d.salesperson_id;
