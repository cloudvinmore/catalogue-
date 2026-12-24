import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { MapPin, Phone } from 'lucide-react';
import { VoucherButton } from '@/components/complaints/voucher-button';
import { MarkRead } from '@/components/mark-read';
import { PageBackLink } from '@/components/page-back-link';
import { buttonVariants } from '@/components/ui/button';
import { PERMISSION_LABEL } from '@/lib/auth/permissions';
import { requireRole } from '@/lib/auth/session';
import { complaintStamp, DECISION_LABEL, decisionTerms, dutyName, hasVoucher, PRIORITY_LABEL, RECOMMENDATION_LABEL, telHref } from '@/lib/complaints/shared';
import { mapsHref } from '@/lib/ops/maps';
import { nowWithTeams } from '@/lib/ops/now-with';
import { officePhone } from '@/lib/ops/office-phone';
import { taskTitle } from '@/lib/ops/task-text';
import { getOpsTask, listDrivers } from '@/lib/ops/tasks';
import { CreditNoteForm } from './credit-form';
import { JobForms } from './task-panels';
import { TicketNo } from '@/components/complaints/ticket-no';

export const metadata: Metadata = { title: 'Task' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const card = 'rounded-card border border-line bg-surface p-4 shadow-contact sm:p-5';

export default async function OpsTaskPage({ params }: { params: Promise<{ id: string }> }) {
  const [profile, { id }] = await Promise.all([requireRole(['super_admin', 'ops_staff']), params]);
  if (!UUID.test(id)) notFound();
  const t = await getOpsTask(id);
  if (!t) notFound();
  // Receiving and warehouse work a return from its own screen (047).
  if (t.kind === 'RECEIVE' || t.kind === 'TRIAGE') redirect(`/ops/returns/${t.complaint_id}`);

  const slug = t.duty.replace(/^ops_/, '');
  const holds = Boolean(profile.permissions[t.duty]);
  const open = t.status === 'OPEN';
  const owns = t.role === 'OWNER' && open && holds;
  const assigns = owns && t.duty === 'ops_dispatch';
  const voucher = holds && t.status !== 'CANCELLED' && (t.duty === 'ops_dispatch' || t.duty === 'ops_service') && hasVoucher(t.complaint_status, t.decision);
  const terms = decisionTerms(t.service_mode, t.charge_mode);
  const place = [t.address, t.city].filter(Boolean).join(', ');
  const dispatches = t.duty === 'ops_dispatch';
  // Dispatch and Service are the two who go there.
  const goes = dispatches || t.duty === 'ops_service';
  const mapHref = goes ? mapsHref(t.firm, t.address, t.city) : null;
  const accounts = t.kind === 'ACCOUNTS';
  // Dispatch may need the Service person on a repair or a spare part (063). No number published: the office.
  const service = dispatches && open ? (t.service_contacts ?? null) : null;
  // Accounts ask whoever approved it: their number when it is on their own ID card (065), else the office.
  const callsOffice = (service && !service.length) || (accounts && open && !t.approver_phone);
  const [drivers, teams, office] = await Promise.all([
    assigns ? listDrivers() : [],
    t.role === 'VIEW' && open ? nowWithTeams([t]) : null,
    callsOffice ? officePhone(profile.id) : null,
  ]);
  const now = teams?.get(t.complaint_id) ?? null;
  // What else is still being worked on, for the accounts question "does this close the complaint?" (063)
  const stillOpen = t.open_with ? [...new Set(t.open_with.filter((w) => w.kind !== 'ACCOUNTS').map((w) => dutyName(w.duty)))].join(' and ') : null;

  const facts: [string, string | null][] = [
    ['Product', t.item ?? 'No product chosen'],
    ['Decision', t.decision ? [DECISION_LABEL[t.decision], terms].filter(Boolean).join(', ') : null],
    ['The check recommended', t.recommendation ? RECOMMENDATION_LABEL[t.recommendation] : null],
    ['Priority', t.priority === 'HIGH' ? PRIORITY_LABEL.HIGH : null],
    ['Complaint registered', t.registered_at ? complaintStamp(t.registered_at) : null],
    ['Approved by', t.approved_by_name ? [t.approved_by_name, t.decided_at ? complaintStamp(t.decided_at) : null].filter(Boolean).join(', ') : null],
    // Dispatch edits these below; everyone else with the job reads them.
    ['Driver', assigns ? null : t.driver_name],
    ['Vehicle number', assigns ? null : t.vehicle_no],
    // (054) Accounts sees that the return reached the warehouse, and afterwards the number it recorded
    ['Received at warehouse', t.received_at ? complaintStamp(t.received_at) : null],
    ['Credit note no.', accounts ? (t.credit_note_ref ?? null) : null],
  ];
  const creditDone = accounts && t.status === 'DONE';

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 pb-24 lg:pb-10">
      <MarkRead entityId={t.complaint_id} />
      <header>
        <PageBackLink href={`/ops/jobs?duty=${slug}`} label="Tasks" />
        <h1 className="page-title text-balance">{creditDone ? 'Credit note recorded' : taskTitle(t.kind, t.duty)}</h1>
        <p className="mt-2 text-sm text-muted tabular-nums">
          <TicketNo no={t.token_no} />, {PERMISSION_LABEL[t.duty].label} task opened {complaintStamp(t.created_at)}
        </p>
      </header>

      {t.role === 'VIEW' && open ? (
        <p className="rounded-field bg-tint p-3.5 text-sm text-pretty text-ink-2">
          {now?.text ? (
            <>
              Now with: <span className="font-semibold text-ink">{now.text}</span>.{' '}
            </>
          ) : dispatches ? (
            'The repair is handled by Service. '
          ) : null}
          {!dispatches
            ? 'For your information. After pickup, Receiving checks the item in, then you confirm it.'
            : !now || now.duties.includes('ops_service')
              ? 'Arrange a vehicle only if Service asks for one.'
              : 'There is no vehicle to plan.'}
        </p>
      ) : null}
      {!open ? (
        <div role="status" className="rounded-field bg-tint p-3.5 text-sm text-ink-2">
          <p className="font-semibold text-ink">
            {t.status === 'CANCELLED' ? 'Cancelled because the complaint was closed.' : `Completed${t.done_at ? ` on ${complaintStamp(t.done_at)}` : ''}${t.done_by_name ? ` by ${t.done_by_name}` : ''}.`}
          </p>
          {creditDone && t.credit_note_ref ? (
            <p className="mt-1">
              Credit note no. <span className="font-semibold text-ink tabular-nums" translate="no">{t.credit_note_ref}</span>
            </p>
          ) : null}
          {t.note ? <p className="mt-1 break-words whitespace-pre-line">{t.note}</p> : null}
        </div>
      ) : null}

      <section aria-labelledby="task-dealer" className={card}>
        <h2 id="task-dealer" className="text-lg font-semibold break-words">
          <span className="mb-0.5 block text-sm font-normal text-muted">Dealer</span>
          {t.firm}
        </h2>
        {place ? <p className="mt-1 text-sm break-words text-ink-2">{place}</p> : null}
        {goes && !t.address ? <p className="mt-1 text-sm text-gold-ink">No address on file. Call the dealer for directions.</p> : null}
        {t.contact_name ? (
          <p className="mt-2 text-sm text-ink-2">
            Dealer contact: <span className="font-medium text-ink">{t.contact_name}</span>
          </p>
        ) : null}
        {t.contact_mobile || mapHref ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {t.contact_mobile ? (
              <a href={telHref(t.contact_mobile)} className={buttonVariants({ variant: 'outline' })}>
                <Phone aria-hidden /> Call {t.contact_name ?? 'the dealer'}
              </a>
            ) : null}
            {mapHref ? (
              <a href={mapHref} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline' })}>
                <MapPin aria-hidden /> Open in Maps
              </a>
            ) : null}
          </div>
        ) : null}
      </section>

      <section aria-labelledby="task-details" className={card}>
        <h2 id="task-details" className="text-lg font-semibold">
          Details
        </h2>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          {facts
            .filter((f): f is [string, string] => Boolean(f[1]))
            .map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted">{k}</dt>
                <dd className="min-w-0 font-semibold break-words">{v}</dd>
              </div>
            ))}
        </dl>
        {t.description ? (
          <>
            <h3 className="mt-4 text-sm text-muted">Reported problem</h3>
            <p className="mt-1 text-sm leading-relaxed break-words whitespace-pre-line">{t.description}</p>
          </>
        ) : null}
      </section>

      {service?.length || (accounts && open && t.approver_phone) || office ? (
        <section aria-labelledby="task-ask" className={card}>
          <h2 id="task-ask" className="text-lg font-semibold">
            {accounts ? 'Questions about the amount' : 'Service'}
          </h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {service?.map((s) => (
              <a key={s.phone} href={telHref(s.phone)} className={buttonVariants({ variant: 'outline' })}>
                <Phone aria-hidden /> Call {s.name}
              </a>
            ))}
            {accounts && t.approver_phone ? (
              <a href={telHref(t.approver_phone)} className={buttonVariants({ variant: 'outline' })}>
                <Phone aria-hidden /> Call {t.approved_by_name ?? 'the approver'}
              </a>
            ) : null}
            {office ? (
              <a href={telHref(office)} className={buttonVariants({ variant: 'outline' })}>
                <Phone aria-hidden /> Call the office
              </a>
            ) : null}
          </div>
        </section>
      ) : null}

      {owns && accounts ? (
        <CreditNoteForm complaintId={t.complaint_id} stillOpen={stillOpen} />
      ) : owns ? (
        <JobForms
          id={t.id}
          complaintId={t.complaint_id}
          assign={assigns ? { drivers, driverName: t.driver_name, vehicleNo: t.vehicle_no } : null}
          finish={t.kind === 'PICKUP' ? 'scan' : 'mark'}
        />
      ) : null}

      {voucher ? <VoucherButton complaintId={t.complaint_id} tokenNo={t.token_no} /> : null}
    </div>
  );
}
