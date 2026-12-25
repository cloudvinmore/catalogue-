// Waking the database connection when someone comes back to the app (pure: the browser leaf and scripts/check-speed-b.ts share it).

/** Answers with nothing at all: see the route. */
export const WAKE_PATH = '/api/health/warm';

/**
 * Supabase lets its connections go after about 25 s without a call: the sign-in check then takes 220 to 450 ms instead of about 20
 * (logs of 2026-12-24/25). Away for less than this, nothing has gone cold and nothing is sent.
 */
export const AWAY_MS = 25_000;
/** And never two calls closer than this, however often the window is switched. */
export const WAKE_GAP_MS = 25_000;

type Deps = { now: () => number; online: () => boolean; send: () => void };

/** `left` when the app goes out of sight or loses focus, `back` when it returns (or the network does). */
export function createWaker({ now, online, send }: Deps) {
  let awaySince: number | null = null;
  let sentAt: number | null = null;
  return {
    left() {
      awaySince ??= now(); // hiding a tab also blurs it: the first one counts
    },
    back() {
      if (awaySince === null || !online()) return; // offline: still away, the `online` event asks again
      const t = now();
      const away = t - awaySince;
      awaySince = null;
      if (away < AWAY_MS || (sentAt !== null && t - sentAt < WAKE_GAP_MS)) return;
      sentAt = t;
      send();
    },
  };
}
