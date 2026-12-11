// "Hide prices" on a dealer phone: the parts server and browser both read. No secrets and no Node imports.

export const DEALER_HIDE_COOKIE = 'indfurn_dealer_hide';
/** Hidden is the safe state, so it lasts until the dealer reveals with their password: 400 days is a browser's longest cookie. */
export const DEALER_HIDE_MAX_AGE_S = 400 * 24 * 60 * 60;
/** `dealerhide:<expiry>.<signature>`, unlike the visit and present cookies so none can pass as another. */
export const DEALER_HIDE_VALUE_RE = /^dealerhide:(\d+)\.([\w-]+)$/;
