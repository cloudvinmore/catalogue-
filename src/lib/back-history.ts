/*
 * Which of the app's own screens sits behind this one in the browser history. Each history entry carries the path it was opened
 * from, so it survives a reload and back / forward: a push records the screen it left, a replace keeps the record, and a full
 * page load (sign-in, lock, a scanned link, a cold start) has none. PageBackLink steps back through history only when that
 * record is the parent it names, so it never lands anywhere else. Loaded on every page, the public ID card included: name no
 * screen of the app here.
 */
const KEY = '__backFrom';

export function previousPath(): string | null {
  const from: unknown = window.history.state?.[KEY];
  return typeof from === 'string' ? from : null;
}

/** Call once, before the router wraps the same two methods: its own history writes then pass through these. */
export function trackBackHistory() {
  const push = window.history.pushState.bind(window.history);
  const replace = window.history.replaceState.bind(window.history);
  window.history.pushState = (data, unused, url) => push({ ...data, [KEY]: window.location.pathname }, unused, url);
  window.history.replaceState = (data, unused, url) => replace({ ...data, [KEY]: previousPath() }, unused, url);
}
