// Content-Security-Policy for pages (built per request in src/middleware.ts; Edge-safe, no Node APIs).

/**
 * Scripts need this request's nonce; 'strict-dynamic' lets the framework's own scripts load their chunks. Styles allow inline
 * (React style attributes and the motion library). Photos, claim videos and uploads come from Supabase; previews use blob:/data:.
 * connect-src has blob:/data: because the 3D viewer unpacks a model's textures into memory and reads them back with fetch; neither
 * can reach another server. No worker or WebAssembly source is needed: compressed models are refused at upload (lib/model-file.ts).
 * Only `next dev` needs eval and websockets.
 */
export function contentSecurityPolicy(opts: { nonce: string; supabaseUrl: string; isDev: boolean; https: boolean }): string {
  let supabase = '';
  try {
    supabase = new URL(opts.supabaseUrl).origin;
  } catch {
    // not configured: same-origin only
  }
  const from = (...sources: string[]) => sources.filter(Boolean).join(' ');
  return [
    "default-src 'self'",
    `script-src ${from("'self'", `'nonce-${opts.nonce}'`, "'strict-dynamic'", opts.isDev ? "'unsafe-eval'" : '')}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src ${from("'self'", 'blob:', 'data:', supabase)}`,
    `media-src ${from("'self'", 'blob:', 'data:', supabase)}`,
    `connect-src ${from("'self'", 'blob:', 'data:', supabase, opts.isDev ? 'ws: wss:' : '')}`,
    "font-src 'self' data:",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    ...(opts.https ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
}
