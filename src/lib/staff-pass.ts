import { istDay } from '@/lib/ist-date';

/**
 * Small, client-safe helpers for the staff pass (the credential on /id/<token>, /I/<TOKEN> and the /account preview).
 * Kept apart from staff-card.ts, which is server-only and reads the database.
 */

const JOINED_FMT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** A Staff ID as it is stamped on the pass: "IN1027" -> "IN-1027", "EMP-001" stays, anything unusual is shown as typed. */
export function formatStaffId(code: string): string {
  const text = code.trim();
  const m = /^([A-Za-z]+)-?(\d+)$/.exec(text);
  return m ? `${m[1].toUpperCase()}-${m[2]}` : text;
}

function parseIsoDay(iso: string | null | undefined): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1980 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return { year, month, day };
}

/** The year a person joined, from the `doj` date the card function returns ("2024-06-03" -> "2024"); null when missing or implausible. */
export function joinedYear(doj: string | null | undefined): string | null {
  const parsed = parseIsoDay(doj);
  return parsed ? String(parsed.year) : null;
}

/** Full formatted joining date ("12 Mar 2024") from `YYYY-MM-DD`; null when missing or invalid. */
export function formatJoiningDate(doj: string | null | undefined): string | null {
  const parsed = parseIsoDay(doj);
  if (!parsed) return null;
  return JOINED_FMT.format(new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)));
}

/** Live tenure from joining date against today's IST date (e.g. "2 yrs 9 mos", "8 mos", "< 1 mo"); null when missing or future. */
export function calculateTenure(doj: string | null | undefined, todayIso = istDay()): string | null {
  const start = parseIsoDay(doj);
  const end = parseIsoDay(todayIso);
  if (!start || !end) return null;
  if (end.year < start.year || (end.year === start.year && (end.month < start.month || (end.month === start.month && end.day < start.day)))) {
    return null;
  }
  let totalMonths = (end.year - start.year) * 12 + (end.month - start.month);
  if (end.day < start.day) totalMonths -= 1;
  if (totalMonths <= 0) return '< 1 mo';
  const years = Math.floor(totalMonths / 12);
  const months = totalMonths % 12;
  const parts: string[] = [];
  if (years > 0) parts.push(`${years} ${years === 1 ? 'yr' : 'yrs'}`);
  if (months > 0) parts.push(`${months} ${months === 1 ? 'mo' : 'mos'}`);
  return parts.join(' ');
}

/** Digits for tel: and wa.me, with India's code added to a bare 10 digit number (a trunk "0" before it, or "00" before a country code, is dropped). */
export function dialDigits(phone: string): string {
  let d = phone.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d.length === 10 ? `91${d}` : d;
}

/** A number as it is read aloud: "+91 98470 12345" for an Indian mobile, "+<digits>" for anything else. Input is `dialDigits` output. */
export function formatDialNumber(digits: string): string {
  return digits.length === 12 && digits.startsWith('91') ? `+91 ${digits.slice(2, 7)} ${digits.slice(7)}` : `+${digits}`;
}
