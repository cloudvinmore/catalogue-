import 'server-only';
import { notifyUsers } from '@/lib/notifications/push';

/*
 * The dealer approval alert (040). Call it only after admin_decide_dealer / admin_decide_dealer_staff has succeeded, with the
 * login the database itself names. No price, no name, nothing internal: this can show on a lock screen.
 *
 * A login approved for the first time has never signed in, so it has no saved browser: the row lands in its inbox and no push
 * is sent. The WhatsApp message on the approval banner is what reaches them.
 */
export async function notifyDealerApproved(profileId: string, partnerId: string): Promise<void> {
  await notifyUsers({
    profileIds: [profileId],
    kind: 'DEALER_APPROVED',
    title: 'Access Approved · INDFURN Partner Portal',
    body: `Your Partner ID ${partnerId} is ready. Tap to accept the agreement and set your password.`,
    href: '/dealer/login',
    entityId: profileId,
  });
}
