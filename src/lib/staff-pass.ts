/**
 * Small, client-safe helpers for the staff pass (the credential on /id/<token>, /I/<TOKEN> and the /account preview).
 * Kept apart from staff-card.ts, which is server-only and reads the database.
 */

/** A Staff ID as it is stamped on the pass: "IN1027" -> "IN-1027", "EMP-001" stays, anything unusual is shown as typed. */
export function formatStaffId(code: string): string {
  const text = code.trim();
  const m = /^([A-Za-z]+)-?(\d+)$/.exec(text);
  return m ? `${m[1].toUpperCase()}-${m[2]}` : text;
}

/** The year a person joined, from the `doj` date the card function returns ("2024-06-03" -> "2024"); null when missing or implausible. */
export function joinedYear(doj: string | null | undefined): string | null {
  const m = /^(\d{4})-\d{2}-\d{2}/.exec(doj ?? '');
  if (!m) return null;
  const year = Number(m[1]);
  return year >= 1980 && year <= 2100 ? m[1] : null;
}
