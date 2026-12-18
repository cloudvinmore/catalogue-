import 'server-only';
import { sign } from '@/lib/cookie-sign';

/**
 * The catalogue reference on a dealer's screens ("Ref · 8K4M2P-7QXA"), so a camera photo of a screen can be traced. Six
 * characters name the LOGIN (HMAC-SHA256 of the Dealer ID), four more name the PRODUCT as that login sees it (HMAC of Dealer ID
 * and product id, so a product part copied from another login means nothing). Both under VISIT_COOKIE_SECRET, so a code cannot
 * be worked out or forged without the server, and nothing is stored: /admin/dealers finds a code by working them out again.
 * Changing the secret changes every code, and photos taken before can then no longer be traced.
 */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford Base32 without 0 and 1: no O/0 or I/L/1 to misread
const LENGTH = 6;
const PRODUCT_LENGTH = 4;

export const TRACE_CODE_RE = new RegExp(`^[${ALPHABET}]{${LENGTH}}$`);
const REF_CODE_RE = new RegExp(`^[${ALPHABET}]{${LENGTH}}(?:[${ALPHABET}]{${PRODUCT_LENGTH}})?$`);

function codeOf(message: string, length: number): string {
  let n = Buffer.from(sign(message), 'base64url').readUIntBE(0, 6);
  let code = '';
  for (let i = 0; i < length; i++) {
    code += ALPHABET[n % ALPHABET.length];
    n = Math.floor(n / ALPHABET.length);
  }
  return code;
}

/** The login part. Unchanged since 6-character codes were the whole reference, so photos taken then still trace. */
export function dealerTraceCode(employeeCode: string): string {
  return codeOf(`dealer-trace:${employeeCode.toUpperCase()}`, LENGTH);
}

/** The product part: four characters that belong to this login AND this product. */
export function productRefCode(employeeCode: string, productId: string): string {
  return codeOf(`dealer-ref:${employeeCode.toUpperCase()}:${productId.toLowerCase()}`, PRODUCT_LENGTH);
}

/** What a dealer's screen prints for one product: `<login 6>-<product 4>`. */
export function dealerProductRef(employeeCode: string, productId: string): string {
  return `${dealerTraceCode(employeeCode)}-${productRefCode(employeeCode, productId)}`;
}

/*
 * Staff references (internal logins other than the owner): the same alphabet, lengths, secret and `<login 6>-<product 4>` shape,
 * but their own HMAC messages (`staff-trace:` / `staff-ref:`), so a staff code never equals a dealer code for the same text and a
 * code read off a photo says which kind of login it names. The two dealer messages above must never change: every dealer photo
 * ever taken is traced by them.
 */

/** The login part of a staff reference. */
export function staffTraceCode(employeeCode: string): string {
  return codeOf(`staff-trace:${employeeCode.toUpperCase()}`, LENGTH);
}

/** The product part of a staff reference: four characters that belong to this login AND this product. */
export function staffProductRefCode(employeeCode: string, productId: string): string {
  return codeOf(`staff-ref:${employeeCode.toUpperCase()}:${productId.toLowerCase()}`, PRODUCT_LENGTH);
}

/** What a staff screen prints for one product: `<login 6>-<product 4>`. */
export function staffProductRef(employeeCode: string, productId: string): string {
  return `${staffTraceCode(employeeCode)}-${staffProductRefCode(employeeCode, productId)}`;
}

/** What someone types off a photo ("ref · 8k4m2p-7qxa", or an older "8K4M2P"), or null when it cannot be a reference. */
export function parseRefCode(input: string): { login: string; product: string | null } | null {
  let code = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  // Only a leading label is dropped, and only when a whole code is left: R, E and F are letters a code may itself contain.
  if (code.startsWith('REF') && REF_CODE_RE.test(code.slice(3))) code = code.slice(3);
  if (!REF_CODE_RE.test(code)) return null;
  return { login: code.slice(0, LENGTH), product: code.length > LENGTH ? code.slice(LENGTH) : null };
}

/** A 6-character login code as typed, or null. A code with a product part is read with `parseRefCode`. */
export function normalizeTraceCode(input: string): string | null {
  const parsed = parseRefCode(input);
  return parsed && !parsed.product ? parsed.login : null;
}
