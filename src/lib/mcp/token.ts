import { createHash, randomBytes } from 'node:crypto';

/** `indf_mcp_` and 64 hex characters (256 random bits). The plain key exists once, in the reply that creates it. */
export const TOKEN_START = 'indf_mcp_';
const TOKEN = /^indf_mcp_[0-9a-f]{64}$/;

export const isTokenShaped = (value: string): boolean => TOKEN.test(value);

/** What is stored: enough to tell two keys apart in a list, useless for signing in. */
export const tokenPrefix = (token: string): string => token.slice(0, TOKEN_START.length + 4);

export const hashToken = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');

export function createToken(): { token: string; prefix: string; hash: string } {
  const token = TOKEN_START + randomBytes(32).toString('hex');
  return { token, prefix: tokenPrefix(token), hash: hashToken(token) };
}

/** The key from `Authorization: Bearer <key>`, and from nowhere else: no cookie, no query string. Null when it is not one of ours. */
export function bearerToken(headers: Headers): string | null {
  const match = /^Bearer +(\S+)$/i.exec(headers.get('authorization')?.trim() ?? '');
  return match && isTokenShaped(match[1]) ? match[1] : null;
}
