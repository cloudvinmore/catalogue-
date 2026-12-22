// Sign-in wording that code also compares. Client-safe: no server imports.

/** Said by every server action and route once a person is no longer signed in. */
export const SIGNED_OUT_ERROR = 'You have been signed out. Please sign in again.';

/** 401 when signed out, so the app keeps an unfinished form (`lib/net.ts`); 403 for "signed in, not allowed". */
export const authErrorStatus = (error: string): 401 | 403 => (error === SIGNED_OUT_ERROR ? 401 : 403);
