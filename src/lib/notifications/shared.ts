// Notifications (040): names and checks shared by the server, the browser and the subscribe route.
export type NotificationKind = 'COMPLAINT_NEW' | 'COMPLAINT_INSPECTED' | 'COMPLAINT_DECIDED' | 'COMPLAINT_PICKED_UP' | 'DEALER_APPROVED' | 'COMPLAINT_ASSIGNED' | 'OPS_TASK_NEW' | 'RETURN_PICKED_UP' | 'RETURN_TRIAGE_READY' | 'RETURN_SLA_ESCALATED' | 'CREDIT_NOTE_NEEDED' | 'CREDIT_NOTE_DONE';

/** What the service worker posts to open windows when an alert arrives. public/sw.js uses the same string. */
export const PUSH_MESSAGE = 'indfurn:push';
/** sessionStorage: who this tab has already re-saved its subscription for. Cleared on the sign-in doors. */
export const PUSH_SAVED_KEY = 'indfurn_push_saved';
/** localStorage prefix: `<prefix><profile id>` = "1" when that person switched alerts off on this browser (the account page's switch). */
export const PUSH_OFF_PREFIX = 'indfurn_push_off:';

/**
 * The browser vendors' push services. The server posts to whatever address a browser registered, so anything else is refused
 * (the database holds the same list in push_subscriptions_shape_check).
 */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /\.push\.apple\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];

export function isPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.port && !url.username && PUSH_HOSTS.some((h) => h.test(url.hostname));
  } catch {
    return false;
  }
}

/** The Bell (top bar and dealer header). Plain sentences and counts only: never a price, never a ticket's internal notes. */
export type InboxQueue = { key: 'pending' | 'dealers' | 'complaints' | 'blocked' | 'pickup' | 'tasks'; label: string; detail: string; href: string; count: number };
/** `href` is null when the person could no longer open the page it points at. `when` is already in India's time. */
export type InboxAlert = { id: string; title: string; body: string; href: string | null; when: string; today: boolean; unread: boolean };
/** The Bell's face: a red number only for what needs an answer, a small dot for news not read yet. */
export type BellState = { due: number; unread: number };
/** `offDock`: what waits on screens the dock carries no number for. That is the red number; unread alerts are the dot. */
export type Inbox = { queues: InboxQueue[]; alerts: InboxAlert[]; unread: number; offDock: number };
