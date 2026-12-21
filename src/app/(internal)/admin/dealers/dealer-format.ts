import { DEALER_BRANDS, PRICE_POLICY_LABEL, type DealerRecord, type DealerStatus } from '@/lib/dealer/shared';

/** The wording of /admin/dealers rows and the Manage dialog, in one place (pure, no price figures: a policy name only). */

export const when = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
export const day = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

export const OFFLINE = { ok: false as const, error: 'No connection. Check the network and try again.' };

export const STATUS_DOT: Record<DealerStatus, string> = { PENDING: 'bg-accent', ACTIVE: 'bg-ok', SUSPENDED: 'bg-muted', REVOKED: 'bg-danger' };

/** "Dealer price", "MRP", "No prices", "Dealer price + 12%": the short form of the firm's price option. */
export function priceSummary(d: Pick<DealerRecord, 'pricing'>): string {
  const policy = d.pricing?.policy ?? 'NO_PRICE';
  if (policy === 'NO_PRICE') return 'No prices';
  if (policy === 'DP') return 'Dealer price';
  if (policy === 'MARKUP') return d.pricing?.markup_pct == null ? 'Dealer price + markup' : `Dealer price + ${d.pricing.markup_pct}%`;
  return PRICE_POLICY_LABEL[policy].replace(/ \(.*\)$/, '');
}

/** Team logins that hold a seat: everyone except a rejected request. */
export const seatsUsed = (d: Pick<DealerRecord, 'staff'>) => (d.staff ?? []).filter((s) => s.approval_status !== 'REJECTED').length;

export const brandLabels = (d: Pick<DealerRecord, 'allowed_brands'>) => DEALER_BRANDS.filter((b) => d.allowed_brands.includes(b.value)).map((b) => b.label);

/** The phone, in words people use: never the technical device text (that lives only in the Manage dialog). */
export function deviceState(d: Pick<DealerRecord, 'owner' | 'status'>): { label: string; linked: boolean } {
  const device = d.owner?.device ?? null;
  if (!device) return { label: 'Not linked yet', linked: false };
  if (d.status === 'ACTIVE' && !d.owner?.activated_at) return { label: 'Not activated', linked: false };
  return { label: 'Phone linked', linked: true };
}

/** A live firm (approved once, not revoked) that has nobody looking after it. */
export const needsSalesperson = (d: Pick<DealerRecord, 'status' | 'salesperson_id'>) => (d.status === 'ACTIVE' || d.status === 'SUSPENDED') && !d.salesperson_id;
