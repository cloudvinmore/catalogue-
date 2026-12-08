// One-time codes that turn a tablet into a shared showroom tablet. Server only (node:crypto). Only the hash is stored;
// a code lasts 10 minutes and works once (admin_create_pairing_code / POST /api/devices/pair).
import { createHash, randomInt } from 'node:crypto';

/** No I, O, 0 or 1: the code is read off one screen and typed on another. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LENGTH = 8;

export const generatePairingCode = () => Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

/** Typed codes may carry spaces, dashes or lower case. Null when it cannot be a code. */
export function normalizePairingCode(raw: string): string | null {
  const code = raw.toUpperCase().replace(/[\s-]/g, '');
  return code.length === LENGTH && [...code].every((c) => ALPHABET.includes(c)) ? code : null;
}

export const hashPairingCode = (code: string) => createHash('sha256').update(code).digest('hex');
