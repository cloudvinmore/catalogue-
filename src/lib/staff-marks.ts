import { isDealerRole, isInternalRole } from '@/lib/auth/roles';

/*
 * Which anti-leak marks a screen carries, as one pure rule (no server-only import, so a script can test it).
 *
 *   - `watermark`: the repeating diagonal "<Staff ID> · <Name> · <Department> · <Date>" over the page and the full-screen photos.
 *   - `ref`: the `Ref · XXXXXX-YYYY` reference (tile text, photo tag, beside a price, lightbox tag) and the per-photo `PhotoMark`.
 *   - `shield`: no photo menu, drag, print or save shortcuts.
 *
 * Internal staff except the owner carry all three while browsing. While presenting to a customer in person (Present mode, with or
 * without MRP) only the diagonal watermark steps aside: it is what a customer sees on the screen, and the reference plus the shield
 * keep every photo and price traceable. The owner is never marked. Dealer logins keep their own marks (`/dealer/*`, which has no
 * Present mode), so nothing here changes for them.
 */
export type StaffMarkPolicy = { watermark: boolean; ref: boolean; shield: boolean };

const NONE: StaffMarkPolicy = { watermark: false, ref: false, shield: false };

export function markPolicy(role: string | null | undefined, { presenting = false }: { presenting?: boolean } = {}): StaffMarkPolicy {
  if (isDealerRole(role)) return { watermark: true, ref: true, shield: true };
  if (!role || role === 'super_admin' || !isInternalRole(role)) return NONE;
  return { watermark: !presenting, ref: true, shield: true };
}
