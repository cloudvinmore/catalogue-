import 'server-only';
import { sendNotification, WebPushError } from 'web-push';
import { isPushEndpoint, type NotificationKind } from '@/lib/notifications/shared';
import { createAdminClient } from '@/lib/supabase/admin';

let warned = false;

/** The VAPID pair from the environment, or null: in-app notifications still work without it. */
function vapidDetails() {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) {
    if (!warned) console.warn('[push] NEXT_PUBLIC_VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are not set: phone alerts are skipped.');
    warned = true;
    return null;
  }
  return { publicKey, privateKey, subject: process.env.VAPID_SUBJECT || 'mailto:support@indfurn.com' };
}

export type Notification = {
  profileIds: (string | null | undefined)[];
  kind: NotificationKind;
  /** No prices, and nothing internal when a dealer is among the recipients: this shows on a lock screen. */
  title: string;
  body: string;
  /** A path inside the app. */
  href: string;
  entityId?: string;
};

/**
 * Tells these people: a row in each inbox (user_notifications) and a Web Push to every browser they turned alerts on in.
 * Uses the service role, so call it ONLY from a server action whose own write has already succeeded, with recipients decided
 * by the database. Never throws; run it in after() so the action is not held up.
 */
export async function notifyUsers({ profileIds, kind, title, body, href, entityId }: Notification): Promise<void> {
  const ids = [...new Set(profileIds.filter((id): id is string => !!id))];
  if (!ids.length) return;
  try {
    const admin = createAdminClient();
    const { error } = await admin.from('user_notifications').insert(
      ids.map((profile_id) => ({ profile_id, kind, title: title.slice(0, 200), body: body.slice(0, 500), href, entity_id: entityId ?? null })),
    );
    if (error) console.error('[notify] inbox', error.message);

    const keys = vapidDetails();
    if (!keys) return;
    const { data, error: readError } = await admin.from('push_subscriptions').select('id, endpoint, p256dh, auth').in('profile_id', ids).order('updated_at', { ascending: false }).limit(200);
    if (readError) return console.error('[push] subscriptions', readError.message);

    const payload = JSON.stringify({ title, body, url: href, tag: `${kind}:${entityId ?? href}` });
    const gone: string[] = [];
    await Promise.allSettled(
      (data ?? [])
        .filter((s) => isPushEndpoint(s.endpoint))
        .map(async (s) => {
          try {
            await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { vapidDetails: keys, TTL: 24 * 60 * 60, urgency: 'high', timeout: 8000 });
          } catch (e) {
            const status = e instanceof WebPushError ? e.statusCode : null;
            if (status === 404 || status === 410) gone.push(s.id); // the browser dropped this subscription
            else console.warn('[push] send failed', status ?? (e instanceof Error ? e.message : e)); // never log the endpoint
          }
        }),
    );
    if (gone.length) await admin.from('push_subscriptions').delete().in('id', gone);
  } catch (e) {
    console.error('[notify]', e instanceof Error ? e.message : e);
  }
}
