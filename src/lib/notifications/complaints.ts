import 'server-only';
import { notifyUsers } from '@/lib/notifications/push';
import { createAdminClient } from '@/lib/supabase/admin';
import type { OpsDuty } from '@/lib/auth/permissions';
import type { ComplaintDecision } from '@/lib/complaints/shared';
import { ticketLabel } from '@/lib/complaints/shared';

/*
 * The complaint loop's alerts (040, 046). Call each from the server action that just succeeded. Recipients and every word
 * used here come from complaint_push_targets, which reads nothing from complaint_inspections or complaint_decisions and no price.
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
  /** Team people per duty that has an open task on this complaint. */
  duty_ids: Partial<Record<OpsDuty, string[]>>;
  driver_id: string | null;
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
export async function notifyComplaintRegistered(complaintId: string, actorId?: string): Promise<void> {
  const t = await targets(complaintId);
  if (!t) return;
  await notifyUsers({
    profileIds: (t.salesperson_id ? [t.salesperson_id] : t.approver_ids).filter((id) => id !== actorId),
    kind: 'COMPLAINT_NEW',
    title: `New complaint · ${t.firm}`,
    body: `${ticketLabel(t.token_no)}, ${t.item ?? 'General complaint'}. Tap to call or assess.`,
    href: `/complaints/${complaintId}`,
    entityId: complaintId,
  });
}

/** The assessment is in: the people who decide, except whoever just submitted it. */
export async function notifyComplaintInspected(complaintId: string, actor: { id: string; name: string }): Promise<void> {
  const t = await targets(complaintId);
  if (!t) return;
  await notifyUsers({
    profileIds: t.approver_ids.filter((id) => id !== actor.id),
    kind: 'COMPLAINT_INSPECTED',
    title: `Assessment done · ${ticketLabel(t.token_no)}`,
    body: `${actor.name} assessed ${t.firm}'s complaint. Ready for approval.`,
    href: `/complaints/${complaintId}`,
    entityId: complaintId,
  });
}

/** Fixed sentences only: the office's note and everything from the inspection stay out of a dealer's alert. */
const DEALER_WORDS: Record<ComplaintDecision, string> = {
  RETURN: 'Approved for return. Your return pickup QR is ready in the app.',
  REPLACEMENT: 'Approved for replacement. Your return pickup QR is ready in the app.',
  REPAIR_SERVICE: 'Approved for Repair & Service. INDFURN will arrange it with you.',
  TECHNICAL_GUIDANCE: 'Approved for Technical Guidance. INDFURN will help you with this.',
  SPARE_SUPPLY: 'Approved for Spare Parts Supply.',
  SERVICE: 'Approved for Repair & Service. Your pickup QR is ready in the app.',
  CREDIT_NOTE: 'Credit note approved.',
};
const STAFF_WORDS: Record<ComplaintDecision, string> = {
  RETURN: 'approved for return',
  REPLACEMENT: 'approved for replacement',
  REPAIR_SERVICE: 'approved for Repair & Service',
  TECHNICAL_GUIDANCE: 'approved for Technical Guidance',
  SPARE_SUPPLY: 'approved for Spare Parts Supply',
  SERVICE: 'approved for Repair & Service',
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
      title: `Complaint update · ${ticketLabel(t.token_no)}`,
      body: decision ? DEALER_WORDS[decision] : 'Status updated. Tap to view details.',
      href: `/dealer/complaints/${complaintId}`,
      entityId: complaintId,
    }),
    notifyUsers({
      profileIds: t.salesperson_id && t.salesperson_id !== actorId ? [t.salesperson_id] : [],
      kind: 'COMPLAINT_DECIDED',
      title: `Company decision · ${ticketLabel(t.token_no)}`,
      body: `${t.firm}'s complaint is now ${decision ? STAFF_WORDS[decision] : 'not approved'}.`,
      href: `/complaints/${complaintId}`,
      entityId: complaintId,
    }),
  ]);
}

const DUTY_TASK_TEXT: Record<OpsDuty, string> = {
  ops_dispatch: 'New dispatch work',
  ops_receiving: 'New return to receive',
  ops_warehouse: 'A return is on its way',
  ops_service: 'New service job',
  ops_accounts: 'New accounts work',
};

/** An approval created tasks: everyone on the Team holding a duty that got one, once per duty. */
export async function notifyOpsTasks(complaintId: string): Promise<void> {
  const t = await targets(complaintId);
  if (!t) return;
  await Promise.allSettled(
    (Object.entries(t.duty_ids ?? {}) as [OpsDuty, string[]][]).map(([duty, ids]) =>
      notifyUsers({
        profileIds: ids,
        kind: 'OPS_TASK_NEW',
        title: `${DUTY_TASK_TEXT[duty]} · ${ticketLabel(t.token_no)}`,
        body: `${t.firm} · ${t.item ?? 'General complaint'}.`,
        href: `/ops/jobs?duty=${duty.replace(/^ops_/, '')}`,
        entityId: complaintId,
      }),
    ),
  );
}

/** Dispatch set a driver and vehicle: the dealer (a fixed sentence; the details are on the ticket) and the driver, if they have a login. */
export async function notifyPickupAssigned(complaintId: string): Promise<void> {
  const t = await targets(complaintId);
  if (!t) return;
  await Promise.allSettled([
    notifyUsers({
      profileIds: t.dealer_ids,
      kind: 'COMPLAINT_ASSIGNED',
      title: `Complaint update · ${ticketLabel(t.token_no)}`,
      body: 'A driver and vehicle are assigned. Open the complaint to see them.',
      href: `/dealer/complaints/${complaintId}`,
      entityId: complaintId,
    }),
    notifyUsers({
      profileIds: t.driver_id ? [t.driver_id] : [],
      kind: 'OPS_TASK_NEW',
      title: `You are the driver · ${ticketLabel(t.token_no)}`,
      body: `${t.firm} · ${t.item ?? 'General complaint'}.`,
      href: '/pickup',
      entityId: complaintId,
    }),
  ]);
}

/** The pickup QR was scanned: receiving has a return to check in (047). */
export async function notifyReturnPickedUp(complaintId: string): Promise<void> {
  const t = await targets(complaintId);
  if (!t) return;
  await notifyUsers({
    profileIds: t.duty_ids?.ops_receiving ?? [],
    kind: 'RETURN_PICKED_UP',
    title: `Return picked up · ${ticketLabel(t.token_no)}`,
    body: `${t.firm} · ${t.item ?? 'General complaint'}. Check it in when it arrives.`,
    href: `/ops/returns/${complaintId}`,
    entityId: complaintId,
  });
}

/** Receiving sent its recommendation: the warehouse managers, except whoever just sent it. */
export async function notifyReturnTriageReady(complaintId: string, actorId: string): Promise<void> {
  const t = await targets(complaintId);
  if (!t) return;
  await notifyUsers({
    profileIds: (t.duty_ids?.ops_warehouse ?? []).filter((id) => id !== actorId),
    kind: 'RETURN_TRIAGE_READY',
    title: `Return to confirm · ${ticketLabel(t.token_no)}`,
    body: `${t.firm} · ${t.item ?? 'General complaint'}. Receiving has checked it in.`,
    href: `/ops/returns/${complaintId}`,
    entityId: complaintId,
  });
}

/** An accounts task was opened. */
export async function notifyCreditNoteNeeded(complaintId: string): Promise<void> {
  const t = await targets(complaintId);
  if (!t) return;
  await notifyUsers({
    profileIds: t.duty_ids?.ops_accounts ?? [],
    kind: 'CREDIT_NOTE_NEEDED',
    title: `Credit note to record · ${ticketLabel(t.token_no)}`,
    body: `${t.firm} · ${t.item ?? 'General complaint'}.`,
    href: '/ops/jobs?duty=accounts',
    entityId: complaintId,
  });
}

/** The credit note is recorded: the dealer (a fixed sentence) and the firm's salesperson. */
export async function notifyCreditNoteDone(complaintId: string, closed: boolean): Promise<void> {
  const t = await targets(complaintId);
  if (!t) return;
  await Promise.allSettled([
    notifyUsers({
      profileIds: t.dealer_ids,
      kind: 'CREDIT_NOTE_DONE',
      title: `Complaint update · ${ticketLabel(t.token_no)}`,
      body: closed ? 'Your credit note is issued and this complaint is closed.' : 'Your credit note is issued.',
      href: `/dealer/complaints/${complaintId}`,
      entityId: complaintId,
    }),
    notifyUsers({
      profileIds: [t.salesperson_id],
      kind: 'CREDIT_NOTE_DONE',
      title: `Credit note issued · ${ticketLabel(t.token_no)}`,
      body: closed ? `${t.firm}'s complaint is closed.` : `${t.firm}'s credit note is issued. Other work on the complaint is still open.`,
      href: `/complaints/${complaintId}`,
      entityId: complaintId,
    }),
  ]);
}
