import 'server-only';

/** The address this request came to (a proxy's headers count only when we run one, as in the middleware). Used in answers to that same caller. */
export function requestOrigin(headers: Headers): string {
  const proxied = Number(process.env.TRUSTED_PROXY_HOPS ?? '1') > 0;
  const first = (name: string) => (proxied ? headers.get(name)?.split(',')[0].trim() : undefined);
  const host = (first('x-forwarded-host') || headers.get('host') || '').toLowerCase();
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  return `${first('x-forwarded-proto') || (local ? 'http' : 'https')}://${host}`;
}
