/** Payment link expiry rules, shared by the API route and the panel (no server imports). */
export const MIN_EXPIRY_MINUTES = 15;
export const MAX_EXPIRY_MINUTES = 43_200; // 30 days
const IST_OFFSET_MS = 330 * 60_000; // Asia/Kolkata is UTC+05:30 all year (no DST)
const DAY_MS = 86_400_000;

/** Today's calendar date in IST as YYYY-MM-DD, plus `addDays`. */
export function istDate(addDays = 0, now = Date.now()): string {
  return new Date(now + IST_OFFSET_MS + addDays * DAY_MS).toISOString().slice(0, 10);
}

/** 23:59:59 IST on the given YYYY-MM-DD, or null for a malformed / impossible date. */
export function endOfDayIst(ymd: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const utc = new Date(Date.UTC(y, mo - 1, d, 23, 59, 59));
  if (utc.getUTCFullYear() !== y || utc.getUTCMonth() !== mo - 1 || utc.getUTCDate() !== d) return null;
  return new Date(utc.getTime() - IST_OFFSET_MS);
}

/**
 * The exact expiry instant: `expiresOnDate` (23:59:59 IST) wins over minutes.
 * Returns an error message instead of a date when it is out of range.
 */
export function resolveExpiry(input: { expiryMinutes: number; expiresOnDate?: string | null }, now = Date.now()): { ok: true; at: Date } | { ok: false; error: string } {
  if (input.expiresOnDate) {
    const at = endOfDayIst(input.expiresOnDate);
    if (!at) return { ok: false, error: 'Pick a valid expiry date.' };
    if (at.getTime() < now + MIN_EXPIRY_MINUTES * 60_000) return { ok: false, error: 'The expiry date must be at least 15 minutes from now.' };
    if (input.expiresOnDate > istDate(30, now)) return { ok: false, error: 'A payment link can stay open for 30 days at most.' };
    return { ok: true, at };
  }
  return { ok: true, at: new Date(now + input.expiryMinutes * 60_000) };
}

/** "3d 4h" / "5h 20m" / "mm:ss" for the countdown. */
export function formatLeft(secs: number): string {
  if (secs >= 86_400) return `${Math.floor(secs / 86_400)}d ${Math.floor((secs % 86_400) / 3600)}h`;
  if (secs >= 3600) return `${Math.floor(secs / 3600)}h ${Math.floor((secs % 3600) / 60)}m`;
  return `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
}
