export const STAFF_EMAIL_DOMAIN = 'staff.indfurn.local';
export const EMPLOYEE_CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,19}$/;

/**
 * What an INDFURN ID card can carry (roster IN… / VN…, seeded EMP-…). Stricter than EMPLOYEE_CODE_RE (typed IDs):
 * a scan that does not match is rejected outright, so a UPI, website or Wi-Fi QR never lands in the Staff ID box.
 */
export const STAFF_ID_SCAN_RE = /^(?:(?:IN|VN)\d{3,6}|EMP-\d{2,6})$/;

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
    return STAFF_ID_SCAN_RE.test(code) ? code : null;
  }

  let value = raw.replace(/^INDFURN[:\-]/i, ''); // "INDFURN:EMP-014" would otherwise parse as a URL scheme
  try {
    const url = new URL(value);
    // Only the legacy "?emp=" card link. Any other URL (website, upi://, mailto:, WIFI:...) is not an ID card.
    value = url.protocol === 'http:' || url.protocol === 'https:' ? (url.searchParams.get('emp') ?? '') : '';
  } catch {
    // not a URL
  }
  if (/\s/.test(value)) return null; // free text that is not an ID card
  value = value.replace(/^\*+|\*+$/g, ''); // Code 39 readers may keep the start/stop asterisks
  value = normalizeEmployeeCode(value);
  return STAFF_ID_SCAN_RE.test(value) ? value : null;
}

/** Same function under the name used by the scanners: a 1D barcode (bare Staff ID) or the card QR text both give just the code. */
export const parseStaffIdScan = parseEmployeeQr;

/**
 * The public ID card link: `<origin>/id/<48 hex>`, or `<ORIGIN>/I/<48 HEX>` as a card's QR holds it (upper case, for a smaller
 * QR). Any host, so a card printed on another address still works. The token is lower-cased before it is looked up.
 */
const CARD_PATH_RE = /^\/(?:id|I)\/([0-9a-f]{48})\/?$/i;
export const CARD_TOKEN_RE = /^[0-9a-f]{48}$/;

export type StaffScan = { cardToken: string } | { employeeCode: string };

/** What the sign-in scanner read: the card's link (the server resolves the token) or a Staff ID. Anything else is null. */
export function parseStaffScan(text: string): StaffScan | null {
  try {
    const url = new URL(text.trim());
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      const token = CARD_PATH_RE.exec(url.pathname)?.[1];
      if (token) return { cardToken: token.toLowerCase() };
    }
  } catch {
    // not a URL
  }
  const code = parseStaffIdScan(text);
  return code ? { employeeCode: code } : null;
}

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
  /** Public ID card (014): what the QR code links to, and the signed portrait to print. */
  card_token?: string | null;
  photo_url?: string | null;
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

/** Dealer logins (Phase 2): `DL1001` = the firm's owner, `DL1001-S1` = their staff. Their own mail domain, so the two never collide. */
export const DEALER_EMAIL_DOMAIN = 'dealer.indfurn.local';
export const DEALER_CODE_RE = /^DL\d{4,6}(-S\d{1,2})?$/;

export function dealerEmail(code: string): string {
  return `${normalizeEmployeeCode(code).toLowerCase()}@${DEALER_EMAIL_DOMAIN}`;
}

/** Supabase Auth identity for an employee (never shown to users). */
export function employeeEmail(code: string): string {
  return `${normalizeEmployeeCode(code).toLowerCase()}@${STAFF_EMAIL_DOMAIN}`;
}
