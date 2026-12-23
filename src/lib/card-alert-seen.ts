/**
 * "Mark as seen" on the cancelled ID card warning. The cookie holds the time of the latest cancelled-card scan the person has
 * looked at, and nothing else: a newer scan has another time, so the warning comes back. A preference, never a security check.
 */
export const CARD_ALERT_SEEN = 'indfurn_card_alert_seen';

export function markCardAlertSeen(latestAt: string): void {
  document.cookie = `${CARD_ALERT_SEEN}=${encodeURIComponent(latestAt)}; path=/; max-age=${60 * 60 * 24 * 30}; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`;
}
