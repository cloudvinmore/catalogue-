/**
 * The credit note number Accounts records (047 / 050 / 054): a document number, never an amount. Mirror of the SQL
 * `app.looks_like_amount` (054) plus the allowed characters of `ops_record_credit_note`, so the form can say so before sending.
 * Postgres decides; this only spares a round trip. Client-safe, pure.
 */
const ALLOWED = /^[A-Za-z0-9][A-Za-z0-9 ./_#-]*$/;

export function looksLikeAmount(p: string): boolean {
  return (
    /(^|[^a-z])(rs|inr)\.?\s*[0-9]/i.test(p) || // Rs45000, Rs. 45000, INR 45000
    /(^|[^a-z])rupees?([^a-z]|$)/i.test(p) || // Rupees 45000
    /[0-9]\s*(rs|inr)\.?([^a-z]|$)/i.test(p) || // 45000 Rs, 45000INR
    /[0-9]\s*\/-/.test(p) || // 45000/-, CN-45000/-
    /(^|[^0-9])[0-9]+\.[0-9]{2}([^0-9]|$)/.test(p) || // 45000.00
    /^[0-9]+\s*\.\s*[0-9]+\s*(\/-?)?$/.test(p) || // 45000.5
    /^[0-9]+\s*\/$/.test(p) // 45000/
  );
}

/** The message to show, or null when the number may be sent. */
export function creditNoteRefProblem(raw: string): string | null {
  const ref = raw.trim().replace(/\s+/g, ' ');
  if (!ref) return 'Enter the credit note number.';
  if (ref.length > 60 || !ALLOWED.test(ref) || looksLikeAmount(ref)) return 'Enter only the credit note number: letters, numbers, / and -, without an amount.';
  return null;
}
