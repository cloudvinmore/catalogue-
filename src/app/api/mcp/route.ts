import { after } from 'next/server';
import { RATE_LIMIT_EVENT, type Activity } from '@/lib/mcp/activity';
import { authenticate } from '@/lib/mcp/auth';
import { rpcFor, touchKey } from '@/lib/mcp/data';
import { logActivity, logRateLimited } from '@/lib/mcp/log';
import { requestOrigin } from '@/lib/mcp/origin';
import { photoUrl } from '@/lib/mcp/photo-link';
import { RPC, handleMessage, rpcError, type RpcReply } from '@/lib/mcp/protocol';
import { RESOURCE_METADATA_PATH } from '@/lib/mcp/oauth';
import { thumbnails } from '@/lib/mcp/thumbnails';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/*
 * Read-only access for AI assistants (066, 067). The only way in is `Authorization: Bearer indf_mcp_...`: no cookie or query string is
 * read, and the key is checked before anything else, whatever the method. There is no tool here that changes anything.
 */
const HEADERS = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' };
const MAX_BODY = 100_000;

function send({ status, body }: RpcReply, extra: Record<string, string> = {}): Response {
  const headers = { ...HEADERS, ...extra };
  return body === null ? new Response(null, { status, headers }) : Response.json(body, { status, headers });
}

/** A browser page on another site has no business here. Assistants send no Origin, their own site's, or one that is not a web page. */
function originAllowed(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin || !/^https?:\/\//i.test(origin)) return true;
  try {
    const { protocol, host } = new URL(origin);
    return host === request.headers.get('host') || (protocol === 'https:' && /^(?:[\w-]+\.)*(?:claude\.ai|claude\.com|chatgpt\.com|openai\.com)$/.test(host));
  } catch {
    return false;
  }
}

/** The body as text, or null once it passes the limit. */
async function readBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString('utf8');
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

async function handle(request: Request): Promise<Response> {
  const auth = await authenticate(request.headers);
  if (!auth.ok) {
    const { tokenHash: limited } = auth;
    if (limited) after(() => logRateLimited(limited, RATE_LIMIT_EVENT));
    if (auth.status === 429) return send(rpcError(429, null, RPC.rateLimited, 'Too many requests. Wait a minute.'), { 'Retry-After': String(auth.retryAfterSec ?? 60) });
    if (auth.status === 503) return send(rpcError(503, null, RPC.unavailable, 'Access keys cannot be checked right now'), { 'Retry-After': '60' });
    return send(rpcError(401, null, RPC.unauthorised, 'Unauthorised: a valid access key is required'), {
      // Where an assistant that signs people in (ChatGPT) finds out how. One with an access key ignores it.
      'WWW-Authenticate': `Bearer realm="indfurn-mcp", resource_metadata="${requestOrigin(request.headers)}${RESOURCE_METADATA_PATH}"`,
    });
  }
  if (request.method !== 'POST') return send(rpcError(405, null, RPC.invalidRequest, 'Use POST'), { Allow: 'POST' });
  if (!originAllowed(request)) return send(rpcError(403, null, RPC.forbidden, 'Origin not allowed'));
  if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) return send(rpcError(415, null, RPC.invalidRequest, 'Send application/json'));

  const body = await readBody(request);
  if (body === null) return send(rpcError(413, null, RPC.invalidRequest, 'Message too large'));
  const { scope, tokenHash } = auth.caller;
  const origin = requestOrigin(request.headers);
  let activity: Activity | null = null;
  const reply = await handleMessage(body, request.headers, scope, { rpc: rpcFor(tokenHash), thumbnails, photoUrl: (path) => photoUrl(origin, path) }, (a) => {
    activity = a;
  });
  after(async () => {
    await touchKey(tokenHash);
    if (activity) await logActivity(tokenHash, activity);
  });
  return send(reply);
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE, handle as OPTIONS };
