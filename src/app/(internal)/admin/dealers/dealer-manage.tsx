'use client';

import {
  BadgeIndianRupee,
  Ban,
  CheckCircle2,
  MessageCircle,
  Palette,
  PauseCircle,
  Phone,
  PlayCircle,
  RotateCcw,
  Smartphone,
  SmartphoneNfc,
  UserRoundCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { ConfirmButton } from '@/components/confirm-button';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Disclosure } from '@/components/ui/disclosure';
import { SettingsGroup, SettingsInfoRow, SettingsRow } from '@/components/ui/settings-list';
import { DEALER_STATUS_LABEL, type DealerEnquiryRow, type DealerRecord, type DealerStaff, type DealerStatus } from '@/lib/dealer/shared';
import { approvalMessage } from '@/lib/dealer/messages';
import { whatsappLink } from '@/lib/money';
import { getQrBaseUrl } from '@/lib/qr/base-url';
import { cn } from '@/lib/utils';
import { DealerNotice, type DealerMessage } from './staff-approval';
import { STATUS_DOT, brandLabels, day, deviceState, priceSummary, seatsUsed, when } from './dealer-format';

export function StatusPill({ status }: { status: DealerStatus }) {
  return (
    <Badge className="shrink-0">
      <span className={cn('size-1.5 rounded-full', STATUS_DOT[status])} aria-hidden />
      {DEALER_STATUS_LABEL[status]}
    </Badge>
  );
}

/** Everything the Manage dialog can ask the screen to do. The screen owns the sub-dialogs, so they stack over this one. */
export type ManageActions = {
  prices: () => void;
  salesperson: () => void;
  approve: () => void;
  reject: () => void;
  suspend: () => void;
  resume: () => void;
  revoke: () => void;
  newCode: () => void;
  resetDevice: () => void;
  seats: (allow: boolean) => void;
  teamDecide: (member: DealerStaff, decision: 'APPROVE' | 'REJECT') => void;
  teamActive: (member: DealerStaff, active: boolean) => void;
  teamReset: (member: DealerStaff) => void;
  teamCode: (member: DealerStaff) => void;
};

/**
 * One firm, in the Settings-hub manner: a header with who and how to reach them, then rows grouped by job. Each row states the
 * current value and opens the same dialog the list used to have a button for (those stack over this one, so the page never jumps).
 * The firm is read live by the screen, so an optimistic update shows here at once.
 */
export function DealerManageDialog({
  open,
  onClose,
  dealer: d,
  salespeopleNames,
  enquiries,
  waitingForApproval,
  message,
  busy,
  actions,
}: {
  open: boolean;
  onClose: () => void;
  dealer: DealerRecord;
  salespeopleNames: Record<string, string>;
  enquiries: DealerEnquiryRow[];
  /** Team logins of this firm that wait for INDFURN. */
  waitingForApproval: number;
  message: DealerMessage;
  busy: boolean;
  actions: ManageActions;
}) {
  const live = d.status === 'ACTIVE' || d.status === 'SUSPENDED';
  const device = d.owner?.device ?? null;
  const person = d.salesperson_id ? salespeopleNames[d.salesperson_id] : undefined;
  const brands = brandLabels(d);
  const state = deviceState(d);
  const canReinstall = !!d.owner && d.status !== 'SUSPENDED' && d.status !== 'REVOKED';
  const canReset = !!d.owner && !!device && d.status !== 'REVOKED';
  const team = d.staff ?? [];

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title={d.firm}
      note={`Registered ${day.format(new Date(d.created_at))}`}
      size="lg"
      focusSelector={null}
      busy={busy}
      footer={
        <DialogActions>
          <Button onClick={onClose} disabled={busy}>
            Done
          </Button>
        </DialogActions>
      }
    >
      <DealerNotice message={message} />

      <div className="flex flex-col gap-3 rounded-card border border-line bg-tint/50 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-tag bg-surface px-1.5 py-0.5 font-mono text-xs font-semibold tabular-nums ring-1 ring-line" translate="no">
            {d.dealer_code}
          </span>
          <StatusPill status={d.status} />
        </div>
        <p className="text-sm break-words text-ink-2">
          {d.contact_name ?? 'No contact name'}
          {d.mobile ? (
            <>
              {' · '}
              <span className="tabular-nums">{d.mobile}</span>
            </>
          ) : null}
        </p>
        {d.mobile ? (
          <div className="flex flex-wrap gap-2">
            <a href={`tel:+91${d.mobile}`} className={buttonVariants({ variant: 'outline', className: 'max-sm:flex-1' })}>
              <Phone aria-hidden /> Call
            </a>
            <a href={whatsappLink(d.mobile, '')} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline', className: 'max-sm:flex-1' })}>
              <MessageCircle aria-hidden /> WhatsApp
            </a>
          </div>
        ) : null}
      </div>

      {live ? (
        <SettingsGroup title="Access & assignment">
          <SettingsRow icon={<BadgeIndianRupee />} label="Pricing policy" value={priceSummary(d)} onClick={actions.prices} disabled={busy} />
          <SettingsRow
            icon={<UserRoundCheck />}
            label="Assigned salesperson"
            value={person ?? 'Not assigned'}
            badge={person ? undefined : <Badge className="border-accent/40 bg-accent/10">Unassigned</Badge>}
            onClick={actions.salesperson}
            disabled={busy}
          />
          <SettingsInfoRow
            icon={<Palette />}
            label="Brands & seats"
            value={
              <>
                <span translate="no">{brands.length ? brands.join(', ') : 'No brands'}</span>
                <br />
                {seatsUsed(d)} of {d.max_sub_users} team logins used
              </>
            }
          />
          {d.status === 'ACTIVE' && d.mobile ? (
            <SettingsRow
              icon={<MessageCircle />}
              label="Send access message"
              value="Sign-in link and Partner ID on WhatsApp"
              href={whatsappLink(d.mobile, approvalMessage({ name: d.contact_name, firm: d.firm, partnerId: d.dealer_code, link: `${getQrBaseUrl()}/dealer/login`, activated: !!d.owner?.activated_at }))}
            />
          ) : null}
        </SettingsGroup>
      ) : d.status === 'PENDING' ? (
        <SettingsGroup title="Registration">
          <SettingsInfoRow label="Contact" value={d.contact_name ?? 'Not recorded'} />
          <SettingsInfoRow label="Mobile" value={d.mobile ?? 'Not recorded'} />
          <SettingsInfoRow label="Phone" value={state.label} />
        </SettingsGroup>
      ) : (
        <SettingsGroup title="Registration">
          <SettingsInfoRow label="Result" value={d.approved_at ? 'Access revoked' : 'Registration rejected'} />
          {d.status_changed_at ? <SettingsInfoRow label="Changed" value={day.format(new Date(d.status_changed_at))} /> : null}
        </SettingsGroup>
      )}

      {d.seats_requested != null && d.status !== 'REVOKED' ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-accent/40 bg-accent/10 px-4 py-3">
          <p className="min-w-0 flex-1 basis-40 text-sm">
            Asks for <span className="font-semibold tabular-nums">{d.seats_requested}</span> team logins (has {d.max_sub_users}).
          </p>
          <div className="flex gap-2">
            <Button size="sm" className="hit-44" disabled={busy} onClick={() => actions.seats(true)}>
              Allow
            </Button>
            <Button size="sm" variant="outline" className="hit-44" disabled={busy} onClick={() => actions.seats(false)}>
              Decline
            </Button>
          </div>
        </div>
      ) : null}

      {canReinstall || canReset || (d.status !== 'REVOKED' && d.owner) ? (
        <SettingsGroup title="Device & security">
          {d.owner && d.status !== 'REVOKED' ? (
            <SettingsInfoRow
              icon={<Smartphone />}
              label="Bound device"
              value={
                <>
                  {state.label}
                  {device ? (
                    <span className="mt-0.5 block font-mono text-[11px] break-all text-muted/80" translate="no">
                      {[device.ua_summary ?? 'registered', `since ${when.format(new Date(device.bound_at))}`].join(' · ')}
                    </span>
                  ) : null}
                </>
              }
            />
          ) : null}
          {canReinstall ? <SettingsRow icon={<SmartphoneNfc />} label="New phone / Re-install" value="Re-activate and set a new password" onClick={actions.newCode} disabled={busy} /> : null}
          {canReset ? <SettingsRow icon={<RotateCcw />} label="Reset device" value="Unlink the phone, keep the password" onClick={actions.resetDevice} disabled={busy} /> : null}
        </SettingsGroup>
      ) : null}

      {team.length && d.status !== 'REVOKED' ? (
        <Disclosure label={`Team logins (${team.length}${waitingForApproval ? `, ${waitingForApproval} waiting for approval` : ''})`}>
          <ul className="divide-y divide-line">
            {team.map((s) => (
              <TeamRow
                key={s.id}
                member={s}
                busy={busy}
                canApprove={d.status === 'ACTIVE'}
                onDecide={(decision) => actions.teamDecide(s, decision)}
                onActive={(active) => actions.teamActive(s, active)}
                onReset={() => actions.teamReset(s)}
                onCode={() => actions.teamCode(s)}
              />
            ))}
          </ul>
        </Disclosure>
      ) : null}

      {enquiries.length ? (
        <Disclosure label={`Recent enquiries (${enquiries.length})`}>
          <ul className="divide-y divide-line">
            {enquiries.map((e) => (
              <li key={e.id} className="py-3 first:pt-0 last:pb-0">
                <p className="text-sm font-semibold break-words">
                  {e.by} <span className="font-normal text-muted">· {when.format(new Date(e.at))} · to {e.target === 'SALESPERSON' ? 'salesperson' : 'firm owner'}</span>
                </p>
                <ul className="mt-1 text-sm break-words text-ink-2">
                  {e.lines.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}

      {d.status !== 'REVOKED' ? (
        <SettingsGroup title="Account status">
          {d.status === 'PENDING' ? (
            <>
              <SettingsRow icon={<CheckCircle2 />} tone="primary" label="Approve dealer" value="Choose brands, prices and a salesperson" onClick={actions.approve} disabled={busy} />
              <SettingsRow icon={<XCircle />} tone="danger" label="Reject application" value="They get no access" onClick={actions.reject} disabled={busy} />
            </>
          ) : null}
          {d.status === 'ACTIVE' ? (
            <>
              <SettingsRow icon={<PauseCircle />} label="Suspend access" value="Signs them out until you resume" onClick={actions.suspend} disabled={busy} />
              <SettingsRow icon={<Ban />} tone="danger" label="Revoke permanently" value="Phone and team logins stop working" onClick={actions.revoke} disabled={busy} />
            </>
          ) : null}
          {d.status === 'SUSPENDED' ? (
            <>
              <SettingsRow icon={<PlayCircle />} tone="primary" label="Resume access" value="They can sign in again" onClick={actions.resume} disabled={busy} />
              <SettingsRow icon={<Ban />} tone="danger" label="Revoke permanently" value="Phone and team logins stop working" onClick={actions.revoke} disabled={busy} />
            </>
          ) : null}
        </SettingsGroup>
      ) : null}
    </FloatingDialog>
  );
}

function TeamRow({ member: s, busy, canApprove, onActive, onReset, onCode, onDecide }: { member: DealerStaff; busy: boolean; canApprove: boolean; onActive: (active: boolean) => void; onReset: () => void; onCode: () => void; onDecide: (decision: 'APPROVE' | 'REJECT') => void }) {
  const pending = s.approval_status === 'PENDING';
  const state = !s.is_active ? 'Switched off' : pending ? 'Waiting for INDFURN approval' : s.activated_at ? 'Active' : 'Not activated yet';
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex items-start gap-2.5">
        <Users className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
        <div className="min-w-0">
          <p className="text-sm font-semibold break-words">
            {s.name}, <span className="tabular-nums" translate="no">{s.code}</span>
          </p>
          <p className="text-[13px] text-muted">{[state, s.mobile, s.device ? 'Phone linked' : 'Not linked yet'].filter(Boolean).join(' · ')}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {pending ? (
          <>
            {canApprove ? (
              <ConfirmButton size="sm" className="hit-44" disabled={busy} confirmLabel="Tap again to approve" onConfirm={() => onDecide('APPROVE')}>
                Approve
              </ConfirmButton>
            ) : null}
            <ConfirmButton size="sm" variant="outline" className="hit-44" disabled={busy} confirmLabel="Tap again to reject" onConfirm={() => onDecide('REJECT')}>
              Reject
            </ConfirmButton>
          </>
        ) : null}
        {pending && s.is_active ? null : s.is_active ? (
          <ConfirmButton size="sm" variant="outline" className="hit-44" disabled={busy} confirmLabel="Tap again to switch off" onConfirm={() => onActive(false)}>
            Switch off
          </ConfirmButton>
        ) : (
          <Button size="sm" variant="outline" className="hit-44" disabled={busy} onClick={() => onActive(true)}>
            Switch on
          </Button>
        )}
        <Button size="sm" variant="outline" className="hit-44" disabled={busy} onClick={onCode}>
          New phone / Re-install
        </Button>
        {s.device ? (
          <Button size="sm" variant="outline" className="hit-44" disabled={busy} onClick={onReset}>
            Reset device
          </Button>
        ) : null}
      </div>
    </li>
  );
}
