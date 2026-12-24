// Sign-in wording that code also compares. Client-safe: no server imports.

/** Said by every server action and route once a person is no longer signed in. */
export const SIGNED_OUT_ERROR = 'You have been signed out. Please sign in again.';

/** Under the password box when Sign in is tapped with nothing in it (every door). */
export const EMPTY_PASSWORD = 'Enter your password.';
export const hasPassword = (form: HTMLFormElement): boolean => Boolean(new FormData(form).get('password'));

/** 401 when signed out, so the app keeps an unfinished form (`lib/net.ts`); 403 for "signed in, not allowed". */
export const authErrorStatus = (error: string): 401 | 403 => (error === SIGNED_OUT_ERROR ? 401 : 403);
