import 'server-only';
import { sign } from '@/lib/cookie-sign';

/**
 * The catalogue reference printed beside a dealer's prices ("Ref · 8K4M2P"): it names the LOGIN, so a camera photo of a
 * screen can be traced. HMAC-SHA256 of the Dealer ID under VISIT_COOKIE_SECRET, so it cannot be worked out or forged without
 * the server, and nothing is stored: /admin/dealers finds a code by working out every login's again.
 * Changing the secret changes every code, and photos taken before can then no longer be traced.
 */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford Base32 without 0 and 1: no O/0 or I/L/1 to misread
const LENGTH = 6;

export const TRACE_CODE_RE = new RegExp(`^[${ALPHABET}]{${LENGTH}}$`);

export function dealerTraceCode(employeeCode: string): string {
  let n = Buffer.from(sign(`dealer-trace:${employeeCode.toUpperCase()}`), 'base64url').readUIntBE(0, 6);
  let code = '';
  for (let i = 0; i < LENGTH; i++) {
    code += ALPHABET[n % ALPHABET.length];
    n = Math.floor(n / ALPHABET.length);
  }
  return code;
}

/** What someone types off a photo ("ref · 8k4m-2p") as a code, or null. */
export function normalizeTraceCode(input: string): string | null {
  let code = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  // Only a leading label is dropped: R, E and F are letters a code may itself contain.
  if (code.length > LENGTH && code.startsWith('REF')) code = code.slice(3);
  return TRACE_CODE_RE.test(code) ? code : null;
}
