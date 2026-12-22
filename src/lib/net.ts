// Browser requests on showroom Wi-Fi.
import { OFFLINE_ERROR } from '@/lib/net-action';

export class NetworkError extends Error {
  constructor() {
    super(OFFLINE_ERROR);
    this.name = 'NetworkError';
  }
}

const RETRY_AFTER_MS = 800;

export const SESSION_ENDED_EVENT = 'indfurn:session-ended';

/**
 * fetch with ONE retry after a network drop, and only for requests that are safe to send twice: a GET, or a POST that says so
 * with the header `x-idempotent: 1` (searches). Anything that writes is never sent again on its own.
 * A server's error status is returned as usual; an aborted request keeps throwing its AbortError.
 */
export async function fetchJson(input: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  const safe = method === 'GET' || new Headers(init.headers).get('x-idempotent') === '1';
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(input, init);
      // The session ended mid-task: DraftKeeper saves open forms and sends the person to sign in again.
      if (res.status === 401 && typeof window !== 'undefined') window.dispatchEvent(new Event(SESSION_ENDED_EVENT));
      return res;
    } catch (e) {
      if (!(e instanceof TypeError)) throw e;
      if (!safe || attempt > 0) throw new NetworkError();
      await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
      if (init.signal?.aborted) throw e;
    }
  }
}
