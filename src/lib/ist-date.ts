// India's calendar (Asia/Kolkata), whatever timezone the server runs in. A "day" here is a YYYY-MM-DD string. Client-safe.

const DAY_MS = 86_400_000;
const KEY = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Kolkata' });
// The labels format a day string read as UTC midnight, so they are formatted in UTC too: the day cannot shift.
const FULL = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const SHORT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' });
const utc = (day: string) => new Date(`${day}T00:00:00Z`);

export const istDay = (at: Date = new Date()): string => KEY.format(at);

/** The instant a day starts in India, and the instant the next one does. */
export const istDayStart = (day: string): string => new Date(Date.parse(`${day}T00:00:00+05:30`)).toISOString();
export const istDayEnd = (day: string): string => new Date(Date.parse(`${day}T00:00:00+05:30`) + DAY_MS).toISOString();

/** The Monday of that day's week. */
export const weekStart = (day: string): string => new Date(utc(day).getTime() - ((utc(day).getUTCDay() + 6) % 7) * DAY_MS).toISOString().slice(0, 10);

/** The first of that day's month. */
export const monthStart = (day: string): string => `${day.slice(0, 7)}-01`;

/** "14 Dec 2026" */
export const formatDay = (day: string): string => FULL.format(utc(day));
/** "14 Dec" */
export const formatDayShort = (day: string): string => SHORT.format(utc(day));
/** "Monday, 14 Dec 2026" */
export const formatDayLong = (day: string): string => `${WEEKDAY.format(utc(day))}, ${formatDay(day)}`;

/** "8 Dec – 14 Dec 2026"; one day when both ends match; "From …" / "Up to …" when one end is open. */
export function formatDayRange(from: string, to: string): string {
  if (!from) return `Up to ${formatDay(to)}`;
  if (!to) return `From ${formatDay(from)}`;
  if (from === to) return formatDay(to);
  return `${from.slice(0, 4) === to.slice(0, 4) ? SHORT.format(utc(from)) : formatDay(from)} – ${formatDay(to)}`;
}

const CLOCK = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const shift = (day: string, days: number) => new Date(utc(day).getTime() + days * DAY_MS).toISOString().slice(0, 10);

/** "Today", "Yesterday", "Tomorrow", "21 Dec", or "21 Dec 2025" in another year. */
export function formatHumanDay(day: string, today = istDay()): string {
  if (day === today) return 'Today';
  if (day === shift(today, -1)) return 'Yesterday';
  if (day === shift(today, 1)) return 'Tomorrow';
  return day.slice(0, 4) === today.slice(0, 4) ? formatDayShort(day) : formatDay(day);
}
/** "Today · 7:51 PM" or "Yesterday · 7:51 PM" for an instant, in India; older ones by their day alone. */
export function formatMoment(iso: string, today = istDay()): string {
  const day = istDay(new Date(iso));
  const label = formatHumanDay(day, today);
  return day === today || day === shift(today, -1) ? `${label} · ${CLOCK.format(new Date(iso))}` : label;
}
/** "Today", "Yesterday" or "21 Dec" for an instant, in India. */
export const formatRecentDay = (iso: string, today = istDay()): string => formatHumanDay(istDay(new Date(iso)), today);
