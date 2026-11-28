export const STAFF_EMAIL_DOMAIN = 'staff.indfurn.local';
export const EMPLOYEE_CODE_RE = /^[A-Z0-9][A-Z0-9-]{1,19}$/;

export function normalizeEmployeeCode(raw: string): string {
  return raw.trim().toUpperCase();
}

/**
 * The ID card QR stores only the employee code. Accept a few tolerant shapes:
 * "EMP-014", "INDFURN:EMP-014", or a URL with ?emp=EMP-014.
 */
export function parseEmployeeQr(text: string): string | null {
  let value = text.trim();
  try {
    const url = new URL(value);
    value = url.searchParams.get('emp') ?? url.pathname.split('/').filter(Boolean).pop() ?? '';
  } catch {
    // not a URL
  }
  value = normalizeEmployeeCode(value.replace(/^INDFURN[:\-]/i, ''));
  return EMPLOYEE_CODE_RE.test(value) ? value : null;
}

/** Supabase Auth identity for an employee (never shown to users). */
export function employeeEmail(code: string): string {
  return `${normalizeEmployeeCode(code).toLowerCase()}@${STAFF_EMAIL_DOMAIN}`;
}
