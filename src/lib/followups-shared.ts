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
  if (diff < 0) return { label: `Overdue ${Math.abs(diff)}d`, overdue: true, isToday: false };
  if (diff === 0) return { label: 'Due today', overdue: false, isToday: true };
  if (diff === 1) return { label: 'Tomorrow', overdue: false, isToday: false };
  const label = new Date(`${dueDate}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return { label: `Due ${label}`, overdue: false, isToday: false };
}
