/*
 * Discount limits (client-safe, no data access). The server applies them to every line write (src/lib/orders.ts).
 */
import type { PermissionSet } from '@/lib/auth/permissions';
import { round2 } from '@/lib/money';

export type DiscountCaps = { salesMaxPct: number; managerMaxPct: number };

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

export const formatPct = (n: number) => `${round2(n)}%`;
