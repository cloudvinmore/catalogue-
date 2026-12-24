import { redeemCode, type TokenAnswer } from '@/lib/mcp/oauth';
import { requestOrigin } from '@/lib/mcp/origin';
import { clientIp, rateLimitPeek, recordHit } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/*
 * ChatGPT swaps the one-time code from the Allow screen for its own access key (067). No cookie is read; the code, its PKCE verifier
 * and ChatGPT's own address are the whole check. The key is in this one answer and nowhere else.
 */
const answer = ({ status, body }: TokenAnswer, extra: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', Pragma: 'no-cache', 'X-Robots-Tag': 'noindex, nofollow', ...extra } });
const MAX_BODY = 8_000;

export async function POST(request: Request): Promise<Response> {
  // Only refused calls count: everyone's ChatGPT shares a few addresses.
  const failures = `ai-token:${clientIp(request.headers)}`;
  const limit = rateLimitPeek(failures, 60, 60_000);
  if (!limit.ok) return answer({ status: 429, body: { error: 'temporarily_unavailable' } }, { 'Retry-After': String(limit.retryAfterSec) });
  if (!/^application\/x-www-form-urlencoded\b/i.test(request.headers.get('content-type') ?? '') || Number(request.headers.get('content-length') ?? 0) > MAX_BODY) {
    return answer({ status: 400, body: { error: 'invalid_request' } });
  }
  const text = await request.text();
  const result = text.length > MAX_BODY ? { status: 400, body: { error: 'invalid_request' } } : await redeemCode(new URLSearchParams(text), requestOrigin(request.headers));
  if (result.status !== 200) recordHit(failures);
  return answer(result);
}
