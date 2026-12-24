import { protectedResource } from '@/lib/mcp/oauth';
import { requestOrigin } from '@/lib/mcp/origin';

export const dynamic = 'force-dynamic';

/** Which sign-in protects /api/mcp (RFC 9728). Public by design: addresses only, the same for everyone. */
export function GET(request: Request): Response {
  return Response.json(protectedResource(requestOrigin(request.headers)), { headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } });
}
