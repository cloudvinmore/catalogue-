/*
 * Discount approval limits (client-safe, no data access). The database decides (migration 025: app.discount_cap_of,
 * app.line_discount_pct, the lock trigger); these mirror it so a screen can say what will happen before it is tried.
 */
import type { PermissionSet } from '@/lib/auth/permissions';
import { effectiveDiscountPct, round2, type DiscountType } from '@/lib/money';
import type { OrderStatus } from '@/lib/orders-shared';

export type DiscountApprovalStatus = 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
export type DiscountCaps = { salesMaxPct: number; managerMaxPct: number };
export type Approver = 'Manager' | 'Owner';

export const DEFAULT_DISCOUNT_CAPS: DiscountCaps = { salesMaxPct: 5, managerMaxPct: 10 };

/** The stored setting (`app_settings.discount_caps`), read the way SQL reads it: numbers only, 0 to 100, manager never below staff. */
export function parseDiscountCaps(value: unknown): DiscountCaps {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const pick = (x: unknown, fallback: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(100, Math.max(0, x)) : fallback);
  const salesMaxPct = pick(v.sales_max_pct, DEFAULT_DISCOUNT_CAPS.salesMaxPct);
  return { salesMaxPct, managerMaxPct: Math.max(salesMaxPct, pick(v.manager_max_pct, DEFAULT_DISCOUNT_CAPS.managerMaxPct)) };
}

type Who = { role: string; permissions: PermissionSet };

/** This person's own limit in percent; null = no limit (the owner). */
export function discountCapFor(profile: Who, caps: DiscountCaps): number | null {
  if (profile.role === 'super_admin') return null;
  return profile.role === 'manager' && profile.permissions.create_orders ? caps.managerMaxPct : caps.salesMaxPct;
}

/** Who can say yes: a manager for staff within the manager limit, the owner for everything else. */
export function approverFor(pct: number, profile: { role: string }, caps: DiscountCaps): Approver {
  return profile.role === 'manager' || pct > caps.managerMaxPct ? 'Owner' : 'Manager';
}

export const formatPct = (n: number) => `${round2(n)}%`;

type Line = { base: number; netUnit: number; discountType: DiscountType | null; discountValue: number };

/** The highest discount on any line, as SQL measures it (what was typed, or what the net price really gives away). */
export function highestDiscountPct(lines: Line[]): number {
  return lines.reduce((max, l) => {
    const given = l.base > 0 ? round2(((l.base - l.netUnit - 0.01) * 100) / l.base) : 0;
    return Math.max(max, effectiveDiscountPct(l.base, l.discountType, l.discountValue), Math.min(100, given));
  }, 0);
}

export type DiscountApproval = {
  status: DiscountApprovalStatus;
  /** The highest discount the request or approval covers. */
  coversPct: number | null;
  /** While pending the requester's reason; after a review the reviewer's note. */
  note: string | null;
  reviewedBy: string | null;
};

export type DiscountGate =
  | { state: 'clear' }
  | { state: 'needed'; rejected: false }
  | { state: 'needed'; rejected: true; reviewedBy: string | null; note: string | null }
  | { state: 'pending'; note: string | null }
  | { state: 'approved'; reviewedBy: string | null; note: string | null; coversPct: number };

/** What stands between this person and locking the PI. `clear` = nothing to show. */
export function discountGate(pct: number, cap: number | null, approval: DiscountApproval): DiscountGate {
  if (cap === null || pct <= cap) return { state: 'clear' };
  if (approval.status === 'APPROVED' && approval.coversPct !== null && pct <= approval.coversPct) {
    return { state: 'approved', reviewedBy: approval.reviewedBy, note: approval.note, coversPct: approval.coversPct };
  }
  if (approval.status === 'PENDING') return { state: 'pending', note: approval.note };
  if (approval.status === 'REJECTED') return { state: 'needed', rejected: true, reviewedBy: approval.reviewedBy, note: approval.note };
  return { state: 'needed', rejected: false };
}

export type DiscountApprovalRow = {
  orderId: string;
  docNumber: string | null;
  status: OrderStatus;
  customerName: string;
  businessName: string | null;
  segment: string;
  salesperson: string | null;
  requestedAt: string | null;
  note: string | null;
  pct: number;
  amountOff: number;
  total: number;
  itemCount: number;
};
