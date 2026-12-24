import { unstable_rethrow } from 'next/navigation';

export const OFFLINE_ERROR = 'No internet connection. Check your network and try again.';
const FAILED_ERROR = 'Unable to complete this action. Check your connection and try again.';

/** For code fetched on demand (upload tools): logs the engine's own error and returns one whose message is safe to show. */
export function loadError(e: unknown): Error {
  console.error(e);
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  return new Error(offline ? OFFLINE_ERROR : 'Unable to start the upload. Try again. If it fails again, refresh the page.');
}

export type SafeFailure = { ok: false; error: string };

/** fetch() rejects with a TypeError when the request never got an answer. Each engine words it differently. */
function neverArrived(e: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return e instanceof TypeError && /failed to fetch|load failed|networkerror|network request failed|fetch failed/i.test(e.message);
}

/**
 * Awaits a server action or a fetch from a client component. A dropped connection (or any other throw) comes back as
 * `{ ok: false, error }` for the form to show: left uncaught inside a transition it would replace the screen with the error
 * boundary and throw away what the person typed. `redirect()` and `notFound()` are Next's own throws and go through untouched.
 * It never retries: the request may have reached the server.
 */
export async function runSafeAction<T>(action: () => Promise<T>): Promise<T | SafeFailure> {
  try {
    return await action();
  } catch (e) {
    unstable_rethrow(e);
    console.error(e);
    return { ok: false, error: neverArrived(e) ? OFFLINE_ERROR : FAILED_ERROR };
  }
}
