import 'server-only';
import { randomInt } from 'node:crypto';
import { sign } from '@/lib/cookie-sign';
import { INVITE_ALPHABET, INVITE_CODE_LENGTH, INVITE_TOKEN_LENGTH } from './shared';

/**
 * Invite code and registration token. Only their HMAC-SHA256 (keyed with VISIT_COOKIE_SECRET, under its own prefix) is
 * stored, so a read of the table yields nothing usable and a staff session calling the SQL function directly cannot make a
 * working invite. Changing the secret ends open invites (they last hours).
 */
const draw = (length: number) => Array.from({ length }, () => INVITE_ALPHABET[randomInt(INVITE_ALPHABET.length)]).join('');

export const mintInviteCode = () => draw(INVITE_CODE_LENGTH);
export const mintInviteToken = () => draw(INVITE_TOKEN_LENGTH);

export const hashInviteCode = (code: string) => sign(`dealer-invite-code:${code}`);
/** Tied to its code, so equal tokens of two invites do not store the same value. */
export const hashInviteToken = (code: string, token: string) => sign(`dealer-invite-token:${code}:${token}`);
