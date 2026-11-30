export const STAFF_EMAIL_DOMAIN = 'staff.indfurn.local';
export const EMPLOYEE_CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,19}$/;

export function normalizeEmployeeCode(raw: string): string {
  return raw.trim().toUpperCase();
}

/**
 * Matches the ID line of the company card text, whether the lines are separated by newlines or were
 * flattened onto one line: "Staff ID: IN1026", "Employee ID - X", "Emp No: X", "ID: X".
 * The captured value stops at the first space/newline, so the fields after it are never swallowed.
 */
const CARD_ID_RE =
  /(?:^|[\s,;|])(?:(?:staff|employee|emp)\s*(?:id|no\.?|code|number)|id(?:\s*(?:no\.?|number))?)\s*[:=#-]\s*([A-Za-z0-9][A-Za-z0-9-]{1,19})(?![A-Za-z0-9-])/i;

/**
 * Reads ONLY the employee code out of a scanned ID card (QR or 1D barcode). Accepted shapes:
 *   - the Code 128 barcode on the card: just the Staff ID ("IN1026")
 *   - company card text ("Staff Name: ... Staff ID: IN1026 Designation: ..."), multi-line or flattened
 *   - bare codes: "IN1026", "EMP-014", "INDFURN:EMP-014"
 *   - legacy URLs: "https://host/login?emp=EMP-014"
 * Everything else on the card (name, designation, blood group, phones, even a "Role:" or "Password:" line) is
 * ignored on purpose: a QR identifies who is signing in, it never authenticates or authorises anyone.
 * Role, active status and the password check always come from the database and Supabase Auth.
 */
export function parseEmployeeQr(text: string): string | null {
  const raw = text.trim();
  if (!raw || raw.length > 2000) return null;

  const card = CARD_ID_RE.exec(raw);
  if (card) {
    const code = normalizeEmployeeCode(card[1]);
    return EMPLOYEE_CODE_RE.test(code) ? code : null;
  }

  let value = raw;
  try {
    const url = new URL(raw);
    value = url.searchParams.get('emp') ?? url.pathname.split('/').filter(Boolean).pop() ?? '';
  } catch {
    // not a URL
  }
  if (/\s/.test(value)) return null; // free text that is not an ID card
  value = value.replace(/^\*+|\*+$/g, ''); // Code 39 readers may keep the start/stop asterisks
  value = normalizeEmployeeCode(value.replace(/^INDFURN[:\-]/i, ''));
  return EMPLOYEE_CODE_RE.test(value) ? value : null;
}

/** Same function under the name used by the scanners: a 1D barcode (bare Staff ID) or the card QR text both give just the code. */
export const parseStaffIdScan = parseEmployeeQr;

/** The fields printed on the physical card. Role and password are deliberately not part of it. */
export type StaffCard = {
  full_name: string;
  employee_code: string;
  designation?: string | null;
  organisation?: string | null;
  department?: string | null;
  doj?: string | null; // ISO date (YYYY-MM-DD)
  blood_group?: string | null;
  phone?: string | null;
  emergency_phone?: string | null;
};

const dmy = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : iso;
};

/** Company ID card QR text: one "Label: value" per line, empty fields omitted. */
export function buildStaffCardText(c: StaffCard): string {
  const rows: [string, string | null | undefined][] = [
    ['Staff Name', c.full_name],
    ['Staff ID', c.employee_code],
    ['Designation', c.designation],
    ['Organisation', c.organisation],
    ['Department', c.department],
    ['DOJ', c.doj ? dmy(c.doj) : null],
    ['Blood Group', c.blood_group],
    ['Phone No', c.phone],
    ['EM NO', c.emergency_phone],
  ];
  return rows
    .filter(([, v]) => v && String(v).trim())
    .map(([k, v]) => `${k}: ${String(v).trim()}`)
    .join('\n');
}

/** Supabase Auth identity for an employee (never shown to users). */
export function employeeEmail(code: string): string {
  return `${normalizeEmployeeCode(code).toLowerCase()}@${STAFF_EMAIL_DOMAIN}`;
}
