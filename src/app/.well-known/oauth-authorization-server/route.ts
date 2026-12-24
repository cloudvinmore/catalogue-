import { authorizationServer } from '@/lib/mcp/oauth';
import { requestOrigin } from '@/lib/mcp/origin';

export const dynamic = 'force-dynamic';

/** How ChatGPT signs a person in (RFC 8414). Public by design: addresses only, the same for everyone. */
export function GET(request: Request): Response {
  return Response.json(authorizationServer(requestOrigin(request.headers)), { headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } });
}
