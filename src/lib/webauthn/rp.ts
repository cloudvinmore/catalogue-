import 'server-only';
import { APP_URL } from '@/lib/env';

export class PasskeyHostError extends Error {}

/**
 * Relying party (rpID + origin) for this request, so passkeys work on localhost, a Cloudflare Quick Tunnel, Vercel
 * and a VPS without configuration. The host must be recognised, otherwise a forged Host header could pick the rpID:
 *   - localhost (WebAuthn does not accept IP addresses, so 127.0.0.1 is refused with a clear message)
 *   - *.trycloudflare.com (Quick Tunnels): always in dev; in a production build (`next start`) only with WEBAUTHN_ALLOW_TUNNELS=true
 *   - the host of NEXT_PUBLIC_APP_URL
 *   - anything listed in WEBAUTHN_ALLOWED_HOSTS (comma separated: a custom tunnel domain, a Vercel preview domain)
 * Host and scheme come from x-forwarded-host / x-forwarded-proto (what a tunnel or reverse proxy sets), else Host.
 * The browser itself binds every passkey to the page's own origin, so a wrong Host can never yield a usable assertion.
 */
export function relyingParty(headers: Headers): { rpID: string; origin: string } {
  // x-forwarded-* is believed only when a proxy we run sets it (TRUSTED_PROXY_HOPS, default 1; 0 = no proxy).
  const proxied = Number(process.env.TRUSTED_PROXY_HOPS ?? '1') > 0;
  const host = ((proxied ? headers.get('x-forwarded-host') : null) ?? headers.get('host') ?? '').split(',')[0].trim().toLowerCase();
  const hostname = host.replace(/:\d+$/, '');
  if (!hostname) throw new PasskeyHostError('Passkeys need a normal web address.');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.startsWith('[')) {
    throw new PasskeyHostError('Face ID and fingerprint need https or http://localhost. Open the app at localhost or a secure link.');
  }

  let appHost = '';
  try {
    appHost = new URL(APP_URL).hostname.toLowerCase();
  } catch {
    // APP_URL not a URL: ignore
  }
  const extra = (process.env.WEBAUTHN_ALLOWED_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  const tunnelsOk = process.env.NODE_ENV !== 'production' || process.env.WEBAUTHN_ALLOW_TUNNELS === 'true';
  const tunnel = tunnelsOk && hostname.endsWith('.trycloudflare.com');
  const allowed = hostname === 'localhost' || tunnel || hostname === appHost || extra.includes(hostname);
  if (!allowed) throw new PasskeyHostError('Passkeys are not enabled for this address.');

  const forwardedProto = proxied ? headers.get('x-forwarded-proto')?.split(',')[0].trim() : undefined;
  const proto = forwardedProto ?? (hostname === 'localhost' ? 'http' : 'https');
  return { rpID: hostname, origin: `${proto}://${host}` };
}
