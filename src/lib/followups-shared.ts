// Client-safe follow-up types and IST date formatting helpers.
import type { Segment } from '@/lib/customer-shared';

export const FOLLOWUP_STATUSES = ['OPEN', 'DONE', 'DISMISSED'] as const;
export type FollowupStatus = (typeof FOLLOWUP_STATUSES)[number];

export type FollowupRow = {
  id: string;
  customerId: string;
  customerName: string;
  businessName: string | null;
  mobileNumber: string;
  whatsappNumber: string | null;
  segment: Segment;
  /** Read from the end of the billing address; null when it does not clearly name one. */
  town: string | null;
  dueDate: string; // YYYY-MM-DD
  note: string | null;
  status: FollowupStatus;
  assignedToId: string;
  assignedToName: string | null;
  createdAt: string;
  completedAt: string | null;
};

/** Current calendar date in India Standard Time (`YYYY-MM-DD`). */
export function todayIstDate(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);
}

/** Add N calendar days to an IST YYYY-MM-DD string. */
export function addDaysIst(days: number, from = todayIstDate()): string {
  const [y, m, d] = from.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d + days);
  return new Date(utc).toISOString().slice(0, 10);
}

/** Difference in whole calendar days: positive means due in future, 0 means today, negative means overdue. */
export function diffIstDays(dueDate: string, today = todayIstDate()): number {
  const a = Date.parse(`${dueDate}T00:00:00Z`);
  const b = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((a - b) / 86_400_000);
}

export function formatDueBadge(dueDate: string, today = todayIstDate()): { label: string; overdue: boolean; isToday: boolean } {
  const diff = diffIstDays(dueDate, today);
  if (diff < 0) return { label: `Overdue by ${Math.abs(diff)} ${diff === -1 ? 'day' : 'days'}`, overdue: true, isToday: false };
  if (diff === 0) return { label: 'Due today', overdue: false, isToday: true };
  if (diff === 1) return { label: 'Tomorrow', overdue: false, isToday: false };
  const label = new Date(`${dueDate}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return { label: `Due ${label}`, overdue: false, isToday: false };
}

export const FOLLOWUP_METHODS = ['Call', 'WhatsApp', 'Visit'] as const;
export type FollowupMethod = (typeof FOLLOWUP_METHODS)[number];

/** How the visit went, chosen while closing it. Kept on the visit's notes. */
export const VISIT_OUTCOMES = ['Quotation requested', 'Comparing options', 'Decision pending', 'Not interested'] as const;
export type VisitOutcome = (typeof VISIT_OUTCOMES)[number];

/** The note column holds 500 characters; the method and time take a few of them. */
export const FOLLOWUP_NOTE_MAX = 440;

export type FollowupPlan = { method: FollowupMethod | null; /** "10:30 AM" */ time: string | null; note: string };

/** "14:05" (a time input) → "2:05 PM"; '' for anything else. */
export function clockLabel(hhmm: string): string {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!m) return '';
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "2:05 PM" → "14:05", for a time input. */
export function clockValue(label: string | null): string {
  const m = /^(\d{1,2}):(\d{2}) ([AP])M$/.exec(label ?? '');
  if (!m) return '';
  return `${String((Number(m[1]) % 12) + (m[3] === 'P' ? 12 : 0)).padStart(2, '0')}:${m[2]}`;
}

/**
 * A follow-up stores a date and one note. The method and time are written at the start of that note as a plain sentence
 * ("Call at 10:30 AM. Ask about the sofa set."), so it reads properly wherever the note is shown, and `readFollowupNote` takes
 * them back out.
 */
export function writeFollowupNote(p: { method: FollowupMethod; time: string; note: string }): string {
  const at = clockLabel(p.time);
  const note = p.note.trim();
  return `${p.method}${at ? ` at ${at}` : ''}${note ? `. ${note}` : ''}`;
}

export function readFollowupNote(raw: string | null): FollowupPlan {
  const text = (raw ?? '').trim();
  const m = /^(Call|WhatsApp|Visit)(?: at (\d{1,2}:\d{2} [AP]M))?(?:\. ([\s\S]+))?$/.exec(text);
  if (!m) return { method: null, time: null, note: text };
  return { method: m[1] as FollowupMethod, time: m[2] ?? null, note: (m[3] ?? '').trim() };
}

/** Something that happened with a customer: a completed follow-up or a visit. */
export type RecentContact = {
  key: string;
  customerId: string;
  customerName: string;
  businessName: string | null;
  mobileNumber: string;
  whatsappNumber: string | null;
  segment: Segment;
  town: string | null;
  /** ISO instant. */
  at: string;
  /** "Follow-up call completed", "Showroom visit". */
  what: string;
  note: string | null;
  byName: string | null;
};
