'use client';

import { useState } from 'react';
import {
  BadgeIndianRupee,
  Ban,
  CheckCircle2,
  MapPin,
  MessageCircle,
  PauseCircle,
  Phone,
  PlayCircle,
  RotateCcw,
  SlidersHorizontal,
  SmartphoneNfc,
  UserRoundCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { ConfirmButton } from '@/components/confirm-button';
import { DeviceInfoLabel } from '@/components/device-info-label';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Disclosure } from '@/components/ui/disclosure';
import { SettingsGroup, SettingsInfoRow, SettingsRow } from '@/components/ui/settings-list';
import { accessFromRecord, accessSummary } from '@/lib/dealer/catalogue-access';
import { DEALER_STATUS_LABEL, type DealerDevice, type DealerEnquiryRow, type DealerRecord, type DealerStaff, type DealerStatus } from '@/lib/dealer/shared';
import { approvalMessage } from '@/lib/dealer/messages';
import { shortDay } from '@/lib/device/ua';
import { whatsappLink } from '@/lib/money';
import { getQrBaseUrl } from '@/lib/qr/base-url';
import { monogram } from '@/lib/qr/monogram';
import { cn } from '@/lib/utils';
import { DealerNotice, type DealerMessage } from './staff-approval';
import { STATUS_DOT, day, deviceState, formatDealerPhone, priceSummary, priceTierBadge, seatsUsed, when } from './dealer-format';

function telHref(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `tel:+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `tel:+${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `tel:+91${digits.slice(1)}`;
  return `tel:${raw.trim()}`;
}

function deviceMeta(device: DealerDevice): string {
  return [`bound ${shortDay(device.bound_at)}`, device.last_seen_at ? `seen ${shortDay(device.last_seen_at)}` : null].filter(Boolean).join(' · ');
}

/** Framed firm logo (when uploaded and reachable) or crisp architectural monogram avatar. */
export function DealerLogoBadge({
  firm,
  logoUrl,
  size = 'md',
  className,
}: {
  firm: string;
  logoUrl?: string | null;
  size?: 'md' | 'lg';
  className?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = Boolean(logoUrl && failedUrl !== logoUrl);
  const dims = size === 'lg' ? 'size-14 sm:size-16 text-lg sm:text-xl' : 'size-12 text-base';
  return (
    <span
      className={cn(
        'relative flex shrink-0 items-center justify-center overflow-hidden rounded-field border',
        showImage ? 'border-line bg-surface' : 'border-line-strong/45 bg-tint/80 font-display font-bold tracking-[-0.02em] text-ink-2',
        dims,
        className,
      )}
      aria-hidden
    >
      {showImage ? (
        <img
          src={logoUrl!}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrl(logoUrl ?? null)}
          className="size-full object-contain p-1"
        />
      ) : (
        <span translate="no">{monogram(firm) || 'DF'}</span>
      )}
    </span>
  );
}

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
  catalogue: () => void;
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
 * One firm, in the Settings-hub manner: a business-card header with logo/monogram, contact number, status and price tier, then
 * rows grouped by job. Sub-dialogs stack cleanly over this one so the list behind never jumps.
 */
export function DealerManageDialog({
  open,
  onClose,
  dealer: d,
  branding,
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
  branding?: { logoUrl: string | null; city: string | null };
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
  const state = deviceState(d);
  const canReinstall = !!d.owner && d.status !== 'SUSPENDED' && d.status !== 'REVOKED';
  const canReset = !!d.owner && !!device && d.status !== 'REVOKED';
  const team = d.staff ?? [];
  const phone = formatDealerPhone(d.mobile);
  const tier = priceTierBadge(d);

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

      <div className="flex flex-col gap-4 rounded-card border border-line bg-tint/45 p-4 sm:p-5">
        <div className="flex flex-col gap-3.5 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-3.5">
            <DealerLogoBadge firm={d.firm} logoUrl={branding?.logoUrl} size="lg" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-tag bg-surface px-1.5 py-0.5 font-mono text-xs font-semibold tabular-nums ring-1 ring-line" translate="no">
                  {d.dealer_code}
                </span>
                <StatusPill status={d.status} />
              </div>
              <p className="mt-2 text-sm font-medium break-words text-ink">{d.contact_name ?? 'No contact name recorded'}</p>
              {d.mobile && phone ? (
                <a
                  href={telHref(d.mobile)}
                  className="hit-44 mt-0.5 inline-flex items-center gap-1.5 text-sm font-medium tabular-nums text-primary transition-colors hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                >
                  <Phone className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
                  <span>{phone}</span>
                </a>
              ) : (
                <p className="mt-0.5 text-sm text-muted">No contact number</p>
              )}
              {branding?.city ? (
                <p className="mt-1 inline-flex items-center gap-1 text-xs text-muted">
                  <MapPin className="size-3.5 shrink-0" strokeWidth={1.6} aria-hidden />
                  <span>{branding.city}</span>
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex shrink-0 flex-col rounded-field border border-line bg-surface px-3.5 py-2.5 sm:min-w-36 sm:items-end sm:text-right">
            <span className="micro text-muted">Price tier</span>
            {live ? (
              <>
                <span className={cn('mt-0.5 font-display text-lg leading-tight font-bold tracking-[-0.02em] tabular-nums', tier.priced ? 'text-ink' : 'text-muted')}>
                  {tier.label}
                </span>
                <span className="mt-0.5 text-xs text-muted">{tier.basis}</span>
              </>
            ) : d.status === 'PENDING' ? (
              <span className="mt-0.5 text-sm font-medium text-muted">Set on approval</span>
            ) : (
              <span className="mt-0.5 text-sm font-medium text-muted">Inactive</span>
            )}
          </div>
        </div>

        {d.mobile ? (
          <div className="flex flex-wrap gap-2">
            <a href={telHref(d.mobile)} className={buttonVariants({ variant: 'outline', className: 'max-sm:flex-1' })}>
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
          <SettingsRow icon={<BadgeIndianRupee />} label="Price tier" value={priceSummary(d)} onClick={actions.prices} disabled={busy} />
          <SettingsRow
            icon={<UserRoundCheck />}
            label="Assigned salesperson"
            value={person ?? 'Not assigned'}
            badge={person ? undefined : <Badge className="border-accent/40 bg-accent/10">Unassigned</Badge>}
            onClick={actions.salesperson}
            disabled={busy}
          />
          <SettingsRow icon={<SlidersHorizontal />} label="Catalogue access" value={accessSummary(accessFromRecord(d))} onClick={actions.catalogue} disabled={busy} />
          <SettingsInfoRow icon={<Users />} label="Team logins" value={`${seatsUsed(d)} of ${d.max_sub_users} used`} />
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
          <SettingsInfoRow label="Mobile" value={phone ?? 'Not recorded'} />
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
            <div className="flex flex-col gap-2 px-4 py-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[15px] font-medium text-ink">Linked device</span>
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted">
                  <span className={cn('size-1.5 rounded-full', state.linked ? 'bg-ok' : 'bg-line-strong')} aria-hidden />
                  {state.label}
                </span>
              </div>
              {device ? (
                <DeviceInfoLabel uaSummary={device.ua_summary} meta={deviceMeta(device)} />
              ) : (
                <p className="text-[13px] text-muted">No device is currently bound to this account.</p>
              )}
            </div>
          ) : null}
          {canReset ? (
            <SettingsRow
              icon={<RotateCcw />}
              label="Reset device lock"
              value="Unbinds the current phone and signs them out right away"
              onClick={actions.resetDevice}
              disabled={busy}
            />
          ) : null}
          {canReinstall ? (
            <SettingsRow
              icon={<SmartphoneNfc />}
              label="Send setup link"
              value="One-time link to set a password and link a phone; old phone signs out when used"
              onClick={actions.newCode}
              disabled={busy}
            />
          ) : null}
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
                canSendLink={d.status !== 'SUSPENDED'}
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
                  {e.by} <span className="font-normal text-muted">on {when.format(new Date(e.at))} · to {e.target === 'SALESPERSON' ? 'salesperson' : 'firm owner'}</span>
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

function TeamRow({
  member: s,
  busy,
  canApprove,
  canSendLink,
  onActive,
  onReset,
  onCode,
  onDecide,
}: {
  member: DealerStaff;
  busy: boolean;
  canApprove: boolean;
  canSendLink: boolean;
  onActive: (active: boolean) => void;
  onReset: () => void;
  onCode: () => void;
  onDecide: (decision: 'APPROVE' | 'REJECT') => void;
}) {
  const pending = s.approval_status === 'PENDING';
  const state = !s.is_active ? 'Switched off' : pending ? 'Waiting for INDFURN approval' : s.activated_at ? 'Active' : 'Not activated yet';
  const phone = formatDealerPhone(s.mobile);

  return (
    <li className="flex flex-col gap-2.5 py-3.5 first:pt-0 last:pb-0">
      <div className="flex items-start gap-2.5">
        <Users className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold break-words">
            {s.name}, <span className="font-mono text-xs tabular-nums text-ink-2" translate="no">{s.code}</span>
          </p>
          <p className="text-[13px] text-muted">{[state, phone].filter(Boolean).join(' · ')}</p>
          <div className="mt-1.5">
            {s.device ? (
              <DeviceInfoLabel uaSummary={s.device.ua_summary} meta={deviceMeta(s.device)} compact />
            ) : (
              <p className="text-xs text-muted">No device linked</p>
            )}
          </div>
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
        {s.device ? (
          <Button size="sm" variant="outline" className="hit-44" disabled={busy} onClick={onReset}>
            Reset device lock
          </Button>
        ) : null}
        {canSendLink ? (
          <Button size="sm" variant="outline" className="hit-44" disabled={busy} onClick={onCode}>
            Send setup link
          </Button>
        ) : null}
      </div>
    </li>
  );
}
