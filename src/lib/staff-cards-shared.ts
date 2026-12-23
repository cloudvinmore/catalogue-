/**
 * Client-safe types and helpers for permanent Staff ID cards (migration 061) and print exports.
 */

export const CARD_STATUSES = ['ACTIVE', 'PAUSED', 'REVOKED'] as const;
export type StaffCardStatus = (typeof CARD_STATUSES)[number];

export const CARD_REPLACE_REASONS = ['LOST', 'STOLEN', 'DAMAGED', 'REPLACED', 'OTHER'] as const;
export type CardReplaceReason = (typeof CARD_REPLACE_REASONS)[number];

export const CARD_REPLACE_REASON_LABEL: Record<CardReplaceReason, string> = {
  LOST: 'Lost card',
  STOLEN: 'Stolen card',
  DAMAGED: 'Damaged / unreadable',
  REPLACED: 'Replaced',
  OTHER: 'Other',
};

export type StaffCardRegistryRow = {
  token: string;
  profile_id: string | null;
  employee_code: string | null;
  full_name: string | null;
  designation: string | null;
  department: string | null;
  organisation: string | null;
  role: string | null;
  profile_active: boolean;
  status: StaffCardStatus;
  batch_label: string | null;
  redirect_url: string | null;
  custom_meta: Record<string, unknown>;
  issued_at: string;
  paused_at: string | null;
  pause_note: string | null;
  revoked_at: string | null;
  revoked_reason: CardReplaceReason | null;
  revoked_note: string | null;
  replaced_by_token: string | null;
  scans_30d: number;
  last_scan_at: string | null;
  last_scan_city: string | null;
};

export type CardPrintExportRow = {
  id: number;
  exported_by_name: string;
  exported_by_code: string | null;
  export_kind: 'BULK_PDF' | 'DESIGNER_PACK';
  layout: string | null;
  card_count: number;
  included_sensitive: boolean;
  employee_codes: string[];
  created_at: string;
};

export type CardPrintPerson = {
  id: string;
  employee_code: string;
  full_name: string;
  designation: string | null;
  department: string | null;
  organisation: string | null;
  role: string;
  is_active: boolean;
  avatar_path: string | null;
  id_card_token: string;
  card_status: StaffCardStatus;
  card_batch_label: string | null;
  work_phone: string | null;
  show_phone_on_card: boolean;
  show_emergency_on_card: boolean;
  doj: string | null;
  blood_group: string | null;
  emergency_phone: string | null;
  desk_phone: string | null;
  sensitive_allowed: boolean;
  avatarUrl: string | null;
};

/** Safe ASCII-friendly filename fragment for print-merge files (`IN1026_Arjun_Menon`). Never used inside QR URLs. */
export function safeCardFilenamePart(raw: string, fallback = 'staff', maxLen = 40): string {
  const cleaned = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen)
    .replace(/_+$/g, '');
  return cleaned || fallback;
}

/** Unique base filename stem `<StaffID>_<SafeFullName>` with deterministic suffix on collision. */
export function uniqueCardFileStem(employeeCode: string, fullName: string, used: Set<string>): string {
  const base = `${safeCardFilenamePart(employeeCode, 'ID', 20)}_${safeCardFilenamePart(fullName, 'Staff', 36)}`;
  let stem = base;
  let n = 2;
  while (used.has(stem.toLowerCase())) {
    stem = `${base}_${n}`;
    n += 1;
  }
  used.add(stem.toLowerCase());
  return stem;
}

/** Short safe mask of a 48-hex token for admin lists (`a1b2c3…e4f5`). */
export function maskCardToken(token: string): string {
  if (!token || token.length < 12) return token;
  return `${token.slice(0, 6)}…${token.slice(-6)}`;
}

/** CSV cell escaping with formula-injection protection (for Excel / CorelDRAW Print Merge). */
export function csvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
