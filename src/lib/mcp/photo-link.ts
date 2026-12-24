import 'server-only';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { sign } from '@/lib/cookie-sign';

/*
 * The address of one small product photo, good for an hour, so that a chat can show it. The Storage path and the time are sealed inside
 * (AES-256-GCM, our own secret): the address says nothing about where the photo is kept and cannot be changed to open another file.
 * "~" stands for base64url's "-", so the text can never read as an amount or a phone number to the last gate (scrub.ts).
 */
export const PHOTO_PATH = '/api/ai/photo/';
const HOUR = 60 * 60;
const key = () => Buffer.from(sign('ai-photo-key:v1'), 'base64url');

export function sealPhoto(path: string, now = Date.now()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(`${Math.floor(now / 1000) + HOUR}:${path}`, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url').replaceAll('-', '~');
}

/** The Storage path, or null for anything expired, altered or not a product photo. */
export function openPhoto(sealed: string, now = Date.now()): string | null {
  if (!/^[\w~]{40,600}$/.test(sealed)) return null;
  try {
    const bytes = Buffer.from(sealed.replaceAll('~', '-'), 'base64url');
    const open = createDecipheriv('aes-256-gcm', key(), bytes.subarray(0, 12), { authTagLength: 16 });
    open.setAuthTag(bytes.subarray(12, 28));
    const text = Buffer.concat([open.update(bytes.subarray(28)), open.final()]).toString('utf8');
    const cut = text.indexOf(':');
    const path = text.slice(cut + 1);
    return Number(text.slice(0, cut)) * 1000 > now && path.startsWith('products/') && !path.includes('..') ? path : null;
  } catch {
    return null;
  }
}

export const photoUrl = (origin: string, path: string): string => `${origin}${PHOTO_PATH}${sealPhoto(path)}.jpg`;
