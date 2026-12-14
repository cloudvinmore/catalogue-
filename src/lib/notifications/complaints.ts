import 'server-only';
import { notifyUsers } from '@/lib/notifications/push';
import { createAdminClient } from '@/lib/supabase/admin';
import type { ComplaintDecision } from '@/lib/complaints/shared';

/*
 * The complaint loop's three alerts (040). Call each from the server action that just succeeded. Recipients and every word
 * used here come from complaint_push_targets, which reads nothing from complaint_inspections and no price.
 */
type Targets = {
  token_no: string;
  firm: string;
  item: string | null;
  status: string;
  decision: ComplaintDecision | null;
  salesperson_id: string | null;
  approver_ids: string[];
  dealer_ids: string[];
};

async function targets(complaintId: string): Promise<Targets | null> {
  try {
    const { data, error } = await createAdminClient().rpc('complaint_push_targets', { p_id: complaintId });
    if (error) console.error('[notify] complaint targets', error.message);
    return (data as Targets | null) ?? null;
  } catch (e) {
    console.error('[notify] complaint targets', e instanceof Error ? e.message : e);
    return null;
  }
}

/** A dealer registered a complaint: the firm's salesperson, or the approvers when nobody is assigned. */
export async function notifyComplaintRegistered(complaintId: string): Promise<void> {
  const t = await targets(complaintId);
  if (!t) return;
  await notifyUsers({
    profileIds: t.salesperson_id ? [t.salesperson_id] : t.approver_ids,
    kind: 'COMPLAINT_NEW',
    title: `New complaint · ${t.firm}`,
    body: `${t.token_no} — ${t.item ?? 'General complaint'}. Tap to call or inspect.`,
    href: `/complaints/${complaintId}`,
    entityId: complaintId,
  });
}

/** The inspection is in: the people who decide, except whoever just submitted it. */
export async function notifyComplaintInspected(complaintId: string, actor: { id: string; name: string }): Promise<void> {
  const t = await targets(complaintId);
  if (!t) return;
  await notifyUsers({
    profileIds: t.approver_ids.filter((id) => id !== actor.id),
    kind: 'COMPLAINT_INSPECTED',
    title: `Inspection completed · ${t.token_no}`,
    body: `${actor.name} inspected ${t.firm}'s complaint. Ready for company approval.`,
    href: `/complaints/${complaintId}`,
    entityId: complaintId,
  });
}

/** Fixed sentences only: the office's note and everything from the inspection stay out of a dealer's alert. */
const DEALER_WORDS: Record<ComplaintDecision, string> = {
  RETURN: 'Approved for return. Your return pickup QR is ready in the app.',
  REPLACEMENT: 'Approved for replacement. Your return pickup QR is ready in the app.',
  SERVICE: 'Approved for service. Your pickup QR is ready in the app.',
  CREDIT_NOTE: 'Credit note approved.',
};
const STAFF_WORDS: Record<ComplaintDecision, string> = {
  RETURN: 'approved for return',
  REPLACEMENT: 'approved for replacement',
  SERVICE: 'approved for service',
  CREDIT_NOTE: 'approved with a credit note',
};

/** The office decided: the dealer (who raised it, and the firm's owner) and the salesperson. */
export async function notifyComplaintDecided(complaintId: string, actorId: string): Promise<void> {
  const t = await targets(complaintId);
  if (!t) return;
  const decision = t.status === 'APPROVED' ? t.decision : null;
  await Promise.allSettled([
    notifyUsers({
      profileIds: t.dealer_ids,
      kind: 'COMPLAINT_DECIDED',
      title: `Complaint update · ${t.token_no}`,
      body: decision ? DEALER_WORDS[decision] : 'Status updated. Tap to view details.',
      href: `/dealer/complaints/${complaintId}`,
      entityId: complaintId,
    }),
    notifyUsers({
      profileIds: t.salesperson_id && t.salesperson_id !== actorId ? [t.salesperson_id] : [],
      kind: 'COMPLAINT_DECIDED',
      title: `Company decision · ${t.token_no}`,
      body: `${t.firm}'s complaint is now ${decision ? STAFF_WORDS[decision] : 'not approved'}.`,
      href: `/complaints/${complaintId}`,
      entityId: complaintId,
    }),
  ]);
}
