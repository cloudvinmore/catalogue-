import { openPhoto } from '@/lib/mcp/photo-link';
import { thumbnails } from '@/lib/mcp/thumbnails';
import { clientIp, rateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/*
 * One 256 px product photo for a chat window, named by the sealed address /api/mcp handed out (lib/mcp/photo-link.ts). No session is
 * read: the address is the permission, for that one photo and one hour. Anything else is the same 404.
 */
const missing = () => new Response(null, { status: 404, headers: { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' } });

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  const limit = rateLimit(`ai-photo:${clientIp(request.headers)}`, 300, 60_000);
  if (!limit.ok) return new Response(null, { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec), 'Cache-Control': 'private, no-store' } });
  const { token } = await params;
  const path = openPhoto(token.replace(/\.jpg$/, '').replace(/%7e/gi, '~'));
  if (!path) return missing();
  const data = (await thumbnails([path]).catch(() => ({}) as Record<string, string>))[path];
  if (!data) return missing();
  return new Response(new Uint8Array(Buffer.from(data, 'base64')), {
    headers: {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'private, max-age=3600',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
