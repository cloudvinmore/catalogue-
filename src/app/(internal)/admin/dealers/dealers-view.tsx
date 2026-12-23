'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { refreshPendingCounts } from '@/components/pending-count';
import { ChevronRight, Loader2, Lock, MapPin, Phone, Plus, Search, SlidersHorizontal, Store } from 'lucide-react';
import { m } from 'motion/react';
import { AccessImpactBar, BrandPills, DealerCatalogueAccessPicker, useCatalogueIndex } from '@/components/dealer/catalogue-access-picker';
import { DeviceInfoLabel } from '@/components/device-info-label';
import { Disclosure } from '@/components/ui/disclosure';
import { InviteSheet } from '@/components/dealer/invite-sheet';
import { IssuedInvitePanel } from '@/components/dealer/issued-invite';
import { Pills } from '@/components/filter-pills';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { GLIDE } from '@/components/motion/presets';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input, Select } from '@/components/ui/form';
import { SettingsGroup, SettingsRow } from '@/components/ui/settings-list';
import { SkeletonChips, SkeletonRows } from '@/components/ui/skeleton';
import {
  accessChips,
  accessFromRecord,
  accessTag,
  isDefaultAccess,
  isLockedPrice,
  priceVisible,
  sameAccess,
  toRpcPayload,
  visibleSet,
  type AccessDraft,
  type CatalogueAccess,
} from '@/lib/dealer/catalogue-access';
import {
  DEALER_STATUSES,
  DEALER_STATUS_LABEL,
  MARKUP_LIMITS,
  PRICE_POLICIES,
  brandNames,
  type DealerBlock,
  type DealerEnquiryRow,
  type DealerOverview,
  type DealerRecord,
  type IssuedInvite,
  type PricePolicy,
} from '@/lib/dealer/shared';
import type { PendingDealerStaff } from '@/lib/dealer/requests';
import type { Brand } from '@/lib/types';
import { cn, type ActionResult } from '@/lib/utils';
import { DealerNotice, PendingStaffList, firmApproved, useStaffDecision, type DealerMessage } from './staff-approval';
import { createReinstallCode, decideDealer, decideSeatRequest, resetDealerDevice, setDealerPersonActive, setDealerPricing, setDealerSalesperson, setDealerStatus } from './actions';
import { CatalogueAccessDialog } from './catalogue-access-dialog';
import { DealerLogoBadge, DealerManageDialog, StatusPill } from './dealer-manage';
import {
  OFFLINE,
  PRICE_POLICY_CARD,
  brandLabels,
  day,
  deviceState,
  formatDealerPhone,
  needsSalesperson,
  priceSummary,
  priceTierBadge,
  seatsUsed,
  when,
  type DealerBrandingMap,
} from './dealer-format';

const REASON: Record<DealerBlock['reason'], string> = {
  other_device: 'Sign-in from another phone refused',
  no_key: 'Sign-in from a new device refused',
  shared_not_allowed: 'Sign-in from a showroom tablet refused',
  unregistered_session: 'Signed out of the old device',
};

type PriceForm = { policy: PricePolicy; markup: string };
const priceForm = (d: DealerRecord): PriceForm => ({ policy: d.pricing?.policy ?? 'NO_PRICE', markup: d.pricing?.markup_pct == null ? '' : String(d.pricing.markup_pct) });
const priceInput = (f: PriceForm) => ({ policy: f.policy, markup: f.policy === 'MARKUP' && f.markup ? Number(f.markup) : null });

/** The record a dialog was opened for stays mounted while the dialog fades out; each opening starts a fresh form (`n` is its key). */
function useTarget<T>() {
  const [state, set] = useState<{ item: T; open: boolean; n: number } | null>(null);
  return {
    item: state?.item ?? null,
    open: !!state?.open,
    n: state?.n ?? 0,
    show: (item: T) => set((prev) => ({ item, open: true, n: (prev?.n ?? 0) + 1 })),
    hide: () => set((prev) => (prev ? { ...prev, open: false } : prev)),
  };
}

/** One confirmation for every account status action that signs someone out or cannot be undone. */
type Ask = {
  title: string;
  note: string;
  body: string;
  label: string;
  destructive?: boolean;
  action: () => Promise<ActionResult>;
  done: string;
  patch?: { id: string; changes: Partial<DealerRecord> };
  /** The firm is finished with (rejected, revoked): the Manage dialog it was asked from closes too. */
  closeManage?: boolean;
};

/** Unified reset target for owner or team login, with optional one-step new-phone setup link generation. */
type ResetTarget = {
  orgId: string;
  firm: string;
  personName: string;
  profileId: string;
  mobile: string | null;
  canIssueLink: boolean;
  patchChanges: Partial<DealerRecord>;
};

const ALL = 'All';
const FILTERS = [ALL, ...(['ACTIVE', 'PENDING', 'SUSPENDED', 'REVOKED'] as const).map((s) => DEALER_STATUS_LABEL[s])];

export function DealersView({
  overview,
  branding,
  isOwner,
  enquiries,
  tools,
}: {
  overview: DealerOverview;
  branding: DealerBrandingMap;
  isOwner: boolean;
  enquiries: Record<string, DealerEnquiryRow[]>;
  tools: React.ReactNode;
}) {
  const { salespeople, blocks } = overview;
  const router = useRouter();
  // What the server just confirmed shows at once (a firm moves tab, the counts follow); the refreshed overview then replaces it.
  const [patched, setPatched] = useState<{ base: DealerOverview; by: Record<string, Partial<DealerRecord>> }>({ base: overview, by: {} });
  const by = patched.base === overview ? patched.by : {};
  const patch = (id: string, changes: Partial<DealerRecord>) =>
    setPatched((prev) => {
      const current = prev.base === overview ? prev.by : {};
      return { base: overview, by: { ...current, [id]: { ...current[id], ...changes } } };
    });
  const dealers = overview.dealers.map((d) => (by[d.id] ? { ...d, ...by[d.id] } : d));
  const settled = () => {
    refreshPendingCounts();
    router.refresh();
  };
  // Opens on Pending while a registration waits, else on everyone.
  const [filter, setFilter] = useState<string>(() => (overview.dealers.some((d) => d.status === 'PENDING') ? DEALER_STATUS_LABEL.PENDING : ALL));
  const [query, setQuery] = useState('');
  const [unassignedOnly, setUnassignedOnly] = useState(false);
  const [msg, setMsg] = useState<DealerMessage>(null);
  const team = useStaffDecision(setMsg);
  const [inviting, setInviting] = useState(false);
  const managing = useTarget<string>();
  const approving = useTarget<DealerRecord>();
  const pricingFor = useTarget<DealerRecord>();
  const catalogueFor = useTarget<DealerRecord>();
  const assigning = useTarget<DealerRecord>();
  const resetting = useTarget<ResetTarget>();
  const reinstall = useTarget<IssuedInvite>();
  const confirming = useTarget<Ask>();
  const [busy, start] = useTransition();

  // Team logins waiting for INDFURN belong to trading firms. The same rule as pendingStaff() in lib/dealer/requests.ts (server only).
  const waiting: PendingDealerStaff[] = team.open(
    dealers
      .filter((d) => d.status === 'ACTIVE')
      .flatMap((firm) => (firm.staff ?? []).filter((s) => s.approval_status === 'PENDING' && s.is_active).map((member) => ({ firm, member }))),
  );
  const seatRequests = dealers.filter((d) => d.seats_requested != null && d.status !== 'REVOKED');
  const counts: Record<string, number> = { [ALL]: dealers.length, ...Object.fromEntries(DEALER_STATUSES.map((s) => [DEALER_STATUS_LABEL[s], dealers.filter((d) => d.status === s).length])) };
  const unassigned = dealers.filter(needsSalesperson).length;
  const needle = query.trim().toLowerCase();
  const shown = dealers.filter(
    (d) =>
      (filter === ALL || DEALER_STATUS_LABEL[d.status] === filter) &&
      (!unassignedOnly || needsSalesperson(d)) &&
      (!needle || [d.firm, d.dealer_code, d.contact_name ?? '', d.mobile ?? '', branding[d.id]?.city ?? ''].some((v) => v.toLowerCase().includes(needle))),
  );
  const salespersonNames = Object.fromEntries(salespeople.map((p) => [p.id, p.name]));
  const summaryParts = [
    `${dealers.length} ${dealers.length === 1 ? 'dealer' : 'dealers'}`,
    `${counts[DEALER_STATUS_LABEL.ACTIVE]} active`,
    counts[DEALER_STATUS_LABEL.PENDING] ? `${counts[DEALER_STATUS_LABEL.PENDING]} awaiting approval` : null,
  ].filter(Boolean);
  const summary = summaryParts.join(', ');

  /** Runs one server action. A success updates the list from what was just confirmed, then asks the server for the real rows. */
  const run = (action: () => Promise<ActionResult>, done: string, opts?: { patch?: { id: string; changes: Partial<DealerRecord> }; after?: (ok: boolean) => void }) =>
    start(async () => {
      setMsg(null);
      const res = await action().catch(() => OFFLINE);
      setMsg(res.ok ? { tone: 'ok', text: done } : { tone: 'error', text: res.error });
      if (res.ok) {
        if (opts?.patch) patch(opts.patch.id, opts.patch.changes);
        settled();
      }
      opts?.after?.(res.ok);
    });

  const ask = (a: Ask) => confirming.show(a);

  const newCode = (d: DealerRecord, profileId = d.owner!.id, mobile = d.mobile) =>
    start(async () => {
      setMsg(null);
      const res = await createReinstallCode(profileId).catch(() => OFFLINE);
      if (res.ok) reinstall.show({ ...res.data, mobile: mobile ?? '', firm: d.firm });
      else setMsg({ tone: 'error', text: res.error });
    });

  const rejectAsk = (d: DealerRecord): Ask => ({
    title: 'Reject this registration?',
    note: `${d.firm}, ${d.dealer_code}`,
    body: 'This firm will not get access and this cannot be undone from here. Use Approve instead if the details are right.',
    label: 'Reject registration',
    destructive: true,
    action: () => decideDealer({ approve: false, orgId: d.id }),
    done: `${d.firm} was rejected.`,
    patch: { id: d.id, changes: { status: 'REVOKED' } },
    closeManage: true,
  });
  const suspendAsk = (d: DealerRecord): Ask => ({
    title: 'Suspend this dealer?',
    note: `${d.firm}, ${d.dealer_code}`,
    body: 'They will be signed out immediately. Access can be resumed later.',
    label: 'Suspend dealer',
    action: () => setDealerStatus(d.id, 'SUSPENDED'),
    done: `${d.firm} is suspended and signed out.`,
    patch: { id: d.id, changes: { status: 'SUSPENDED' } },
  });
  const revokeAsk = (d: DealerRecord): Ask => ({
    title: 'Revoke this dealer for good?',
    note: `${d.firm}, ${d.dealer_code}`,
    body: 'All access ends immediately, including team logins. This cannot be undone.',
    label: 'Revoke dealer',
    destructive: true,
    action: () => setDealerStatus(d.id, 'REVOKED'),
    done: `${d.firm} is revoked and signed out.`,
    patch: { id: d.id, changes: { status: 'REVOKED' } },
    closeManage: true,
  });
  const seatDecision = (d: DealerRecord, allow: boolean) =>
    run(
      () => decideSeatRequest(d.id, allow),
      allow ? `${d.firm} now has ${d.seats_requested} team logins.` : `Request from ${d.firm} declined.`,
      { patch: { id: d.id, changes: allow ? { max_sub_users: d.seats_requested!, seats_requested: null } : { seats_requested: null } } },
    );

  const open = (d: DealerRecord) => {
    setMsg(null);
    managing.show(d.id);
  };
  const managed = managing.item ? dealers.find((d) => d.id === managing.item) : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-56">
          <h1 className="page-title">Dealers</h1>
          <p className="mt-1.5 text-sm text-pretty text-muted">{summary}</p>
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <Button className="flex-1 sm:order-2 sm:flex-none" onClick={() => setInviting(true)}>
            <Plus aria-hidden /> Invite dealer
          </Button>
          <div className="sm:order-1">{tools}</div>
        </div>
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <Pills label="Dealer status" value={filter} options={FILTERS.filter((f) => f === ALL || f === filter || f === DEALER_STATUS_LABEL.ACTIVE || counts[f] > 0)} counts={counts} onChange={setFilter} />
        </div>
        <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
          <div className="relative min-w-0 flex-1 basis-52 lg:w-72 lg:flex-none">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input type="search" name="dealer-search" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Firm, city or mobile" aria-label="Search dealers" className="pl-10" />
          </div>
          {unassigned ? (
            <button
              type="button"
              aria-pressed={unassignedOnly}
              onClick={() => setUnassignedOnly((v) => !v)}
              className={cn(
                'press-sm hit-44 inline-flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors',
                unassignedOnly ? 'border-accent bg-accent/15 text-ink' : 'border-accent/40 bg-accent/10 text-ink hover:border-accent',
              )}
            >
              Unassigned <span className="tabular-nums text-muted">{unassigned}</span>
            </button>
          ) : null}
        </div>
      </div>

      <DealerNotice message={managing.open ? null : msg} />

      {waiting.length || seatRequests.length ? (
        <section aria-labelledby="attention-h" className="flex flex-col gap-3 rounded-card border border-accent/40 bg-accent/10 p-4">
          <h2 id="attention-h" className="text-sm font-semibold">
            Needs your attention ({waiting.length + seatRequests.length})
          </h2>
          {waiting.length ? (
            <div className="flex flex-col gap-2">
              <h3 className="text-[13px] font-semibold text-ink-2">Team logins waiting for approval ({waiting.length})</h3>
              <PendingStaffList people={waiting} busy={team.busy} decide={team.decide} />
            </div>
          ) : null}
          {seatRequests.length ? (
            <div className="flex flex-col gap-2">
              <h3 className="text-[13px] font-semibold text-ink-2">Team login requests ({seatRequests.length})</h3>
              <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
                {seatRequests.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <p className="min-w-0 flex-1 basis-48 text-sm break-words">
                      <span className="font-semibold">{d.firm}</span> asks for <span className="font-semibold tabular-nums">{d.seats_requested}</span> team logins (has {d.max_sub_users}).
                    </p>
                    <div className="flex gap-2">
                      <Button size="sm" className="hit-44" disabled={busy} onClick={() => seatDecision(d, true)}>
                        Allow
                      </Button>
                      <Button size="sm" variant="outline" className="hit-44" disabled={busy} onClick={() => seatDecision(d, false)}>
                        Decline
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}

      {shown.length ? (
        <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface shadow-contact">
          {shown.map((d) => {
            const live = d.status === 'ACTIVE' || d.status === 'SUSPENDED';
            const person = d.salesperson_id ? salespersonNames[d.salesperson_id] : undefined;
            const brands = brandLabels(d);
            const state = deviceState(d);
            const customTag = live ? accessTag(d) : null;
            const brandInfo = branding[d.id];
            const phone = formatDealerPhone(d.mobile);
            const tier = priceTierBadge(d);
            const device = d.owner?.device ?? null;

            return (
              <li key={d.id} className="relative flex flex-wrap items-start gap-3.5 px-4 py-4 transition-colors sm:flex-nowrap hover:bg-tint/45 sm:items-center sm:gap-4 sm:px-5">
                {/* Whole business card opens Manage; Approve button on Pending rows sits above it. */}
                <button
                  type="button"
                  onClick={() => open(d)}
                  aria-haspopup="dialog"
                  aria-label={`Manage ${d.firm}`}
                  className="absolute inset-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
                />

                <DealerLogoBadge firm={d.firm} logoUrl={brandInfo?.logoUrl} size="md" className="pointer-events-none relative" />

                <div className="pointer-events-none relative flex min-w-0 flex-1 basis-40 flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-[15px] leading-snug font-semibold break-words text-ink">{d.firm}</span>
                      <span className="rounded-tag bg-tint px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-ink-2" translate="no">
                        {d.dealer_code}
                      </span>
                      <StatusPill status={d.status} />
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2">
                      <span className="break-words font-medium">{d.contact_name ?? 'No contact name'}</span>
                      {phone ? (
                        <span className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums text-muted">
                          <Phone className="size-3.5 shrink-0" aria-hidden />
                          {phone}
                        </span>
                      ) : null}
                      {brandInfo?.city ? (
                        <span className="inline-flex items-center gap-1 text-muted">
                          <MapPin className="size-3.5 shrink-0" aria-hidden />
                          {brandInfo.city}
                        </span>
                      ) : null}
                    </div>

                    {live ? (
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted">
                        <div className="flex flex-wrap items-center gap-1">
                          {brands.map((b) => (
                            <span key={b} className="rounded-tag border border-line bg-tint/40 px-1.5 py-0.5 text-[11px] leading-none font-medium text-ink-2" translate="no">
                              {b}
                            </span>
                          ))}
                          {customTag ? <Badge className="px-1.5 py-0 text-[11px] leading-[18px]">{customTag}</Badge> : null}
                        </div>
                        {person ? (
                          <span className="font-medium text-ink-2">{person}</span>
                        ) : (
                          <span className="rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-ink">Unassigned</span>
                        )}
                        <span className="tabular-nums">
                          {seatsUsed(d)}/{d.max_sub_users} logins
                        </span>
                        {device ? (
                          <DeviceInfoLabel uaSummary={device.ua_summary} compact />
                        ) : (
                          <span className="inline-flex items-center gap-1.5">
                            <span className={cn('size-1.5 rounded-full', state.linked ? 'bg-ok' : 'bg-line-strong')} aria-hidden />
                            {state.label}
                          </span>
                        )}
                      </div>
                    ) : d.status === 'PENDING' ? (
                      <p className="mt-1.5 text-xs text-muted">Registered {day.format(new Date(d.created_at))}</p>
                    ) : (
                      <p className="mt-1.5 text-xs text-muted">{d.approved_at ? 'Access revoked' : 'Registration rejected'}</p>
                    )}
                  </div>

                  {live ? (
                    <div className="flex shrink-0 items-baseline justify-between gap-2 border-t border-line/70 pt-2 sm:flex-col sm:items-end sm:border-t-0 sm:pt-0 sm:text-right">
                      <span className="micro text-muted sm:hidden">Price tier</span>
                      <div className="flex items-baseline gap-1.5 sm:flex-col sm:items-end sm:gap-0.5">
                        <span className={cn('text-base leading-tight font-bold tracking-[-0.02em] tabular-nums', tier.priced ? 'text-ink' : 'text-muted')}>
                          {tier.label}
                        </span>
                        <span className="text-[11px] leading-tight text-muted">{tier.basis}</span>
                      </div>
                    </div>
                  ) : null}
                </div>

                {d.status === 'PENDING' ? (
                  <div className="relative flex shrink-0 gap-2 max-sm:w-full sm:self-center">
                    <Button className="max-sm:flex-1" disabled={busy} onClick={() => approving.show(d)}>
                      Approve
                    </Button>
                    <Button variant="outline" className="max-sm:flex-1" disabled={busy} onClick={() => ask(rejectAsk(d))}>
                      Reject
                    </Button>
                  </div>
                ) : (
                  <ChevronRight className="pointer-events-none relative size-4 shrink-0 self-center text-muted" aria-hidden />
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState icon={<Store />} title={needle ? `No dealers match “${query.trim()}”` : unassignedOnly ? 'All dealers have a salesperson' : `No ${filter === ALL ? '' : `${filter.toLowerCase()} `}dealers`}>
          {filter === DEALER_STATUS_LABEL.PENDING && !needle ? 'A registration appears here after a dealer uses an invite.' : null}
        </EmptyState>
      )}

      {blocks.length ? (
        <Disclosure label={`Blocked sign-ins, last 30 days (${blocks.length})`}>
          <ul className="divide-y divide-line">
            {blocks.map((b) => (
              <li key={b.id} className="flex flex-col gap-1 py-3 text-sm first:pt-0 last:pb-0">
                <p className="font-semibold break-words">{[b.firm ?? b.full_name, b.employee_code].filter(Boolean).join(', ')}</p>
                <p className="text-ink-2">{REASON[b.reason]}</p>
                <DeviceInfoLabel
                  uaSummary={b.ua_summary}
                  meta={[when.format(new Date(b.created_at)), b.ip_hint].filter(Boolean).join(' · ')}
                  compact
                />
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}

      <InviteSheet open={inviting} onClose={() => setInviting(false)} salespeople={salespeople} />
      {managed ? (
        <DealerManageDialog
          key={managing.n}
          open={managing.open}
          onClose={managing.hide}
          dealer={managed}
          branding={branding[managed.id]}
          salespeopleNames={salespersonNames}
          enquiries={enquiries[managed.id] ?? []}
          waitingForApproval={waiting.filter((w) => w.firm.id === managed.id).length}
          message={msg}
          busy={busy || team.busy}
          actions={{
            prices: () => pricingFor.show(managed),
            catalogue: () => catalogueFor.show(managed),
            salesperson: () => assigning.show(managed),
            approve: () => approving.show(managed),
            reject: () => ask(rejectAsk(managed)),
            suspend: () => ask(suspendAsk(managed)),
            resume: () => run(() => setDealerStatus(managed.id, 'ACTIVE'), `${managed.firm} can sign in again.`, { patch: { id: managed.id, changes: { status: 'ACTIVE' } } }),
            revoke: () => ask(revokeAsk(managed)),
            newCode: () => newCode(managed),
            resetDevice: () =>
              resetting.show({
                orgId: managed.id,
                firm: managed.firm,
                personName: managed.contact_name ?? managed.firm,
                profileId: managed.owner!.id,
                mobile: managed.mobile,
                canIssueLink: managed.status !== 'SUSPENDED' && managed.status !== 'REVOKED',
                patchChanges: { owner: { ...managed.owner!, device: null } },
              }),
            seats: (allow) => seatDecision(managed, allow),
            teamDecide: (member, decision) => team.decide({ firm: managed, member }, decision),
            teamActive: (member, active) =>
              run(() => setDealerPersonActive(member.id, active), active ? `${member.name} can sign in again.` : `${member.name} is switched off and signed out.`, {
                patch: { id: managed.id, changes: { staff: managed.staff.map((x) => (x.id === member.id ? { ...x, is_active: active } : x)) } },
              }),
            teamReset: (member) =>
              resetting.show({
                orgId: managed.id,
                firm: managed.firm,
                personName: member.name,
                profileId: member.id,
                mobile: member.mobile,
                canIssueLink: managed.status !== 'SUSPENDED' && managed.status !== 'REVOKED',
                patchChanges: { staff: managed.staff.map((x) => (x.id === member.id ? { ...x, device: null } : x)) },
              }),
            teamCode: (member) => newCode(managed, member.id, member.mobile),
          }}
        />
      ) : null}
      {assigning.item ? (
        <SalespersonDialog
          key={assigning.n}
          open={assigning.open}
          dealer={assigning.item}
          salespeople={salespeople}
          onClose={assigning.hide}
          onDone={(salespersonId) => {
            const d = assigning.item!;
            setMsg({ tone: 'ok', text: `Salesperson saved for ${d.firm}.` });
            patch(d.id, { salesperson_id: salespersonId });
            assigning.hide();
            settled();
          }}
        />
      ) : null}
      {approving.item ? (
        <ApproveDealerDialog
          key={approving.n}
          open={approving.open}
          dealer={approving.item}
          salespeople={salespeople}
          isOwner={isOwner}
          onClose={approving.hide}
          onDone={(v) => {
            const d = approving.item!;
            setMsg(firmApproved(d));
            patch(d.id, {
              status: 'ACTIVE',
              allowed_brands: v.brands,
              salesperson_id: v.salespersonId,
              max_sub_users: v.seats,
              ...(v.pricing ? { pricing: v.pricing } : {}),
              ...(v.catalogue_access ? { catalogue_access: v.catalogue_access } : {}),
            });
            approving.hide();
            managing.hide(); // the welcome message and Partner ID show on the page
            settled();
          }}
        />
      ) : null}
      {pricingFor.item ? (
        <PricingDialog
          key={pricingFor.n}
          open={pricingFor.open}
          dealer={pricingFor.item}
          isOwner={isOwner}
          onClose={pricingFor.hide}
          onDone={(pricing) => {
            const d = pricingFor.item!;
            setMsg({ tone: 'ok', text: `Price tier saved for ${d.firm}.` });
            patch(d.id, { pricing });
            pricingFor.hide();
            settled();
          }}
        />
      ) : null}
      {catalogueFor.item ? (
        <CatalogueAccessDialog
          key={catalogueFor.n}
          open={catalogueFor.open}
          dealer={catalogueFor.item}
          onClose={catalogueFor.hide}
          onDone={(next) => {
            const d = catalogueFor.item!;
            setMsg({ tone: 'ok', text: `Catalogue access saved for ${d.firm}.` });
            patch(d.id, next);
            catalogueFor.hide();
            settled();
          }}
        />
      ) : null}
      {resetting.item ? (
        <ResetDeviceDialog
          key={resetting.n}
          open={resetting.open}
          target={resetting.item}
          onClose={resetting.hide}
          onDone={(res) => {
            const target = resetting.item!;
            patch(target.orgId, target.patchChanges);
            resetting.hide();
            settled();
            if (res.invite) {
              setMsg({ tone: 'ok', text: `Device lock reset and setup link created for ${target.personName}.` });
              reinstall.show(res.invite);
            } else if (res.inviteError) {
              setMsg({ tone: 'error', text: `Device lock reset for ${target.personName}, but the setup link failed: ${res.inviteError}` });
            } else {
              setMsg({ tone: 'ok', text: `Device lock reset for ${target.personName}.` });
            }
          }}
        />
      ) : null}
      {reinstall.item ? (
        <FloatingDialog
          key={reinstall.n}
          open={reinstall.open}
          onClose={reinstall.hide}
          title="New-phone setup link"
          note="One-time link to set a new password and link a phone. The previous phone signs out once this link is used."
          size="sm"
          focusSelector={null}
        >
          <IssuedInvitePanel invite={reinstall.item} kind="REINSTALL" />
        </FloatingDialog>
      ) : null}
      {confirming.item ? (
        <FloatingDialog
          key={confirming.n}
          open={confirming.open}
          onClose={confirming.hide}
          title={confirming.item.title}
          note={confirming.item.note}
          size="sm"
          busy={busy}
          focusSelector={null}
          footer={
            <DialogActions>
              <Button variant="ghost" onClick={confirming.hide} disabled={busy}>
                Cancel
              </Button>
              <Button
                variant={confirming.item.destructive ? 'destructive' : 'default'}
                disabled={busy}
                onClick={() => {
                  const a = confirming.item!;
                  run(a.action, a.done, {
                    patch: a.patch,
                    after: (ok) => {
                      confirming.hide();
                      if (ok && a.closeManage) managing.hide();
                    },
                  });
                }}
              >
                {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} {confirming.item.label}
              </Button>
            </DialogActions>
          }
        >
          <p className="text-sm text-pretty text-ink-2">{confirming.item.body}</p>
        </FloatingDialog>
      ) : null}
    </div>
  );
}

/** Unified device-lock reset dialog with optional one-step setup link creation. */
function ResetDeviceDialog({
  open,
  target,
  onClose,
  onDone,
}: {
  open: boolean;
  target: ResetTarget;
  onClose: () => void;
  onDone: (result: { invite?: IssuedInvite; inviteError?: string }) => void;
}) {
  const [issueLink, setIssueLink] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const checkId = useId();

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title="Reset device lock"
      note={`${target.personName} · ${target.firm}`}
      size="sm"
      busy={busy}
      focusSelector={null}
      footer={
        <DialogFooter error={error}>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              setError(null);
              start(async () => {
                const res = await resetDealerDevice(target.profileId).catch(() => OFFLINE);
                if (!res.ok) return setError(res.error);
                if (!issueLink) return onDone({});
                const invite = await createReinstallCode(target.profileId).catch(() => OFFLINE);
                if (invite.ok) {
                  onDone({ invite: { ...invite.data, mobile: target.mobile ?? '', firm: target.firm } });
                } else {
                  onDone({ inviteError: invite.error });
                }
              });
            }}
          >
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Reset device lock
          </Button>
        </DialogFooter>
      }
    >
      <p className="text-sm text-pretty text-ink-2">
        Signs this login out and allows a new phone to be registered. The password is unchanged.
      </p>
      {target.canIssueLink ? (
        <label
          htmlFor={checkId}
          className="flex min-h-11 cursor-pointer items-start gap-3 rounded-field border border-line bg-tint/45 px-3.5 py-3 text-sm transition-colors hover:bg-tint/70 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary"
        >
          <input
            id={checkId}
            type="checkbox"
            checked={issueLink}
            disabled={busy}
            onChange={(e) => setIssueLink(e.target.checked)}
            className="mt-0.5 size-4 shrink-0 accent-primary"
          />
          <span className="min-w-0">
            <span className="block font-medium text-ink">Also generate a new-phone setup link now</span>
            <span className="mt-0.5 block text-xs text-muted">Creates a one-time link to set a fresh password and bind the next phone.</span>
          </span>
        </label>
      ) : null}
    </FloatingDialog>
  );
}

/** Tactile >= 44px radio-card tier selector (replaces cramped parenthetical native select). */
function PriceFields({ value, onChange, isOwner }: { value: PriceForm; onChange: (next: PriceForm) => void; isOwner: boolean }) {
  const groupId = useId();
  return (
    <div className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-2">
        <legend className="text-[13px] font-semibold text-ink-2">Price tier this firm sees</legend>
        {!isOwner ? <p className="text-xs text-muted">Only the owner can assign Dealer price (DP).</p> : null}
        <div className="grid gap-2">
          {PRICE_POLICIES.map((p) => {
            const meta = PRICE_POLICY_CARD[p];
            const locked = p === 'DP' && !isOwner;
            const selected = value.policy === p;
            const inputId = `${groupId}-${p}`;
            return (
              <label
                key={p}
                htmlFor={inputId}
                className={cn(
                  'press-sm flex min-h-14 items-center justify-between gap-3 rounded-field border px-3.5 py-2.5 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary',
                  locked ? 'cursor-not-allowed border-line bg-tint/35 opacity-60' : 'cursor-pointer',
                  selected && !locked ? 'border-primary bg-primary/5 ring-1 ring-primary/25' : !locked && 'border-line bg-surface hover:border-line-strong hover:bg-tint/45',
                )}
              >
                <span className="flex min-w-0 items-center gap-3">
                  <input
                    id={inputId}
                    type="radio"
                    name="policy"
                    value={p}
                    checked={selected}
                    disabled={locked}
                    onChange={() => onChange({ ...value, policy: p })}
                    className="size-4 shrink-0 accent-primary"
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-ink">{meta.short}</span>
                    <span className="block text-xs text-muted">{locked ? 'Owner only' : meta.basis}</span>
                  </span>
                </span>
                {locked ? <Lock className="size-4 shrink-0 text-muted" aria-hidden /> : null}
              </label>
            );
          })}
        </div>
      </fieldset>
      {value.policy === 'MARKUP' ? (
        <Field label="Markup on dealer price, %">
          <Input
            name="markup"
            type="number"
            inputMode="decimal"
            required
            min={MARKUP_LIMITS.min}
            max={MARKUP_LIMITS.max}
            step="0.01"
            value={value.markup}
            onChange={(e) => onChange({ ...value, markup: e.target.value })}
          />
        </Field>
      ) : null}
    </div>
  );
}

function SalespersonField({ value, onChange, salespeople }: { value: string; onChange: (id: string) => void; salespeople: DealerOverview['salespeople'] }) {
  return (
    <Field label="Assigned salesperson" hint={salespeople.length ? 'Sales Staff only.' : 'No Sales Staff member can look after dealers yet. Add one on Staff, with Customers switched on.'}>
      <Select name="salesperson" required value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose…</option>
        {salespeople.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/** The error line above a dialog's pinned buttons. */
function DialogFooter({ error, children }: { error: string | null; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <DialogActions>{children}</DialogActions>
    </div>
  );
}

function SalespersonDialog({ open, dealer, salespeople, onClose, onDone }: { open: boolean; dealer: DealerRecord; salespeople: DealerOverview['salespeople']; onClose: () => void; onDone: (salespersonId: string) => void }) {
  const [salespersonId, setSalesperson] = useState(salespeople.some((p) => p.id === dealer.salesperson_id) ? dealer.salesperson_id! : '');
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const formId = useId();

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title="Assigned salesperson"
      note={`${dealer.firm}, ${dealer.dealer_code}`}
      size="sm"
      busy={busy}
      focusSelector={null}
      footer={
        <DialogFooter error={error}>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Save salesperson
          </Button>
        </DialogFooter>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          if (!salespersonId) return setError('Choose the assigned salesperson');
          start(async () => {
            const res = await setDealerSalesperson(dealer.id, salespersonId).catch(() => OFFLINE);
            if (res.ok) onDone(salespersonId);
            else setError(res.error);
          });
        }}
      >
        <SalespersonField value={salespersonId} onChange={setSalesperson} salespeople={salespeople} />
        <p className="text-sm text-pretty text-muted">The dealer sees this person as their INDFURN contact, and their enquiries and complaints go to them.</p>
      </form>
    </FloatingDialog>
  );
}

function PricingDialog({ open, dealer, isOwner, onClose, onDone }: { open: boolean; dealer: DealerRecord; isOwner: boolean; onClose: () => void; onDone: (pricing: DealerRecord['pricing']) => void }) {
  const [form, setForm] = useState(() => priceForm(dealer));
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const formId = useId();

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title="Price tier"
      note={`${dealer.firm}, ${dealer.dealer_code}`}
      size="sm"
      busy={busy}
      focusSelector={null}
      footer={
        <DialogFooter error={error}>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={busy || (form.policy === 'DP' && !isOwner)}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Save price tier
          </Button>
        </DialogFooter>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          start(async () => {
            const input = priceInput(form);
            const res = await setDealerPricing(dealer.id, input).catch(() => OFFLINE);
            if (res.ok) onDone({ policy: input.policy, markup_pct: input.markup });
            else setError(res.error);
          });
        }}
      >
        <p className="rounded-field border border-line bg-tint/45 px-3 py-2 text-xs text-ink-2">
          Currently saved: <span className="font-semibold text-ink">{priceSummary(dealer)}</span>
        </p>
        <PriceFields value={form} onChange={setForm} isOwner={isOwner} />
        <p className="text-sm text-pretty text-muted">Applies to the firm at once. Team logins can never see more than the firm does.</p>
      </form>
    </FloatingDialog>
  );
}

export type ApprovedValues = {
  brands: Brand[];
  salespersonId: string;
  seats: number;
  /** null when the price option was left as it was. */
  pricing: DealerRecord['pricing'] | null;
  catalogue_access?: CatalogueAccess;
};

/** The approval dialog, also used by /pending's Dealers tab. Setup stays fast and one-tap by default; Catalogue customises access rules (055). */
export function ApproveDealerDialog({
  open,
  dealer,
  salespeople,
  isOwner,
  onClose,
  onDone,
}: {
  open: boolean;
  dealer: DealerRecord;
  salespeople: DealerOverview['salespeople'];
  isOwner: boolean;
  onClose: () => void;
  onDone: (values: ApprovedValues) => void;
}) {
  const [stored] = useState<AccessDraft>(() =>
    accessFromRecord({
      allowed_brands: [...new Set<Brand>([...dealer.allowed_brands, 'GENERAL'])],
      catalogue_access: dealer.catalogue_access,
    }),
  );
  const [draft, setDraft] = useState<AccessDraft>(stored);
  const [price, setPrice] = useState(() => priceForm(dealer));
  const [salespersonId, setSalesperson] = useState(salespeople.some((p) => p.id === dealer.salesperson_id) ? dealer.salesperson_id! : '');
  const [seats, setSeats] = useState('2');
  const [tab, setTab] = useState<'setup' | 'catalogue'>('setup');
  const [priceError, setPriceError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const formId = useId();
  const tabUid = useId();
  const { index, loading: indexLoading, error: indexError, reload: reloadIndex } = useCatalogueIndex({ enabled: open });

  const visCount = index ? visibleSet(index, draft).products.size : null;
  const zeroVisible = visCount === 0;
  const isDefault = isDefaultAccess(draft);
  const lockedLimit = index ? isLockedPrice(draft.price) || (draft.price !== null && !priceVisible(draft.price, index.can)) : isLockedPrice(draft.price);

  const catalogueRowValue = (() => {
    if (!index || visCount === null) return 'All products in the chosen brands';
    if (isDefault) return `All ${visCount} products`;
    const filterChips = accessChips(draft).slice(draft.brands.length);
    const countLabel = lockedLimit ? `Up to ${visCount} of ${index.products.length} products` : `${visCount} of ${index.products.length} products`;
    return filterChips.length ? `${countLabel}, ${filterChips.join(', ')}` : countLabel;
  })();

  const resetFilters = () => {
    if (!index) return;
    setDraft((current) => {
      const locked = isLockedPrice(current.price) || (current.price !== null && !priceVisible(current.price, index.can));
      return {
        brands: current.brands,
        categories: null,
        mode: 'EXCLUDE',
        hidden_product_ids: [],
        allowed_product_ids: [],
        hidden_variant_ids: [],
        price: locked ? current.price : null,
      };
    });
  };

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title="Approve dealer"
      note={`${dealer.firm}, ${dealer.dealer_code}. Choose what they may see, then approve.`}
      size="xl"
      mobileFullScreen
      busy={busy}
      focusSelector={null}
      footer={
        <div className="flex flex-col gap-2.5">
          {index && !isDefault ? <AccessImpactBar index={index} draft={draft} onReset={resetFilters} /> : null}
          <DialogFooter error={error}>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" form={formId} disabled={busy || zeroVisible || priceError}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Approve dealer
            </Button>
          </DialogFooter>
        </div>
      }
    >
      <div className="sticky top-0 z-10 -mx-5 border-b border-line bg-surface px-5 pt-1 pb-3 sm:-mx-6 sm:px-6">
        <div role="tablist" aria-label="Approval setup sections" className="grid grid-cols-2 gap-1 rounded-field border border-line bg-tint/60 p-1 sm:inline-grid sm:w-auto sm:min-w-72">
          {(
            [
              { id: 'setup', label: 'Setup' },
              { id: 'catalogue', label: 'Catalogue' },
            ] as const
          ).map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                id={`${tabUid}-tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`${tabUid}-panel-${t.id}`}
                onClick={() => setTab(t.id)}
                className={cn(
                  'press-sm relative min-h-11 rounded-tag px-4 text-sm font-semibold transition-colors',
                  active ? 'text-ink' : 'text-ink-2 hover:text-ink',
                )}
              >
                {active ? <m.span layoutId={`${tabUid}-tab-pill`} transition={GLIDE} aria-hidden className="absolute inset-0 rounded-tag bg-surface shadow-sm" /> : null}
                <span className="relative z-10">{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <form
        id={formId}
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          if (!salespersonId) {
            setTab('setup');
            return setError('Choose the assigned salesperson');
          }
          if (draft.brands.length === 0) {
            setTab('setup');
            return setError('Choose at least one brand');
          }
          if (priceError) {
            setTab('catalogue');
            return setError('Fix the price limit before approving');
          }
          if (zeroVisible) {
            setTab('catalogue');
            return setError('No product would be visible. Widen the filter.');
          }
          start(async () => {
            const keepPrice = price.policy === 'DP' && !isOwner;
            const sendAccess = (!isDefault || (dealer.catalogue_access ? !isDefaultAccess(dealer.catalogue_access) : false)) && !sameAccess(draft, stored);
            const res = await decideDealer({
              approve: true,
              orgId: dealer.id,
              brands: draft.brands,
              salespersonId,
              seats: Number(seats),
              ...(keepPrice ? {} : { pricing: priceInput(price) }),
              ...(sendAccess ? { access: toRpcPayload(draft, stored) } : {}),
            }).catch(() => OFFLINE);
            if (res.ok) {
              const input = priceInput(price);
              onDone({
                brands: draft.brands,
                salespersonId,
                seats: Number(seats),
                pricing: keepPrice ? null : { policy: input.policy, markup_pct: input.markup },
                ...(sendAccess
                  ? {
                      catalogue_access: {
                        categories: draft.categories,
                        mode: draft.mode,
                        hidden_product_ids: draft.hidden_product_ids,
                        allowed_product_ids: draft.allowed_product_ids,
                        hidden_variant_ids: draft.hidden_variant_ids,
                        price: draft.price,
                        updated_at: new Date().toISOString(),
                      },
                    }
                  : {}),
              });
            } else {
              setError(res.error);
            }
          });
        }}
      >
        <div id={`${tabUid}-panel-setup`} role="tabpanel" aria-labelledby={`${tabUid}-tab-setup`} hidden={tab !== 'setup'} className={cn('flex flex-col gap-5', tab === 'setup' && 'max-w-xl')}>
          <div className="flex flex-col gap-2">
            <span className="text-[13px] font-semibold text-ink-2">Brands this dealer may see</span>
            <BrandPills index={index} draft={draft} onChange={setDraft} />
          </div>
          <SalespersonField value={salespersonId} onChange={setSalesperson} salespeople={salespeople} />
          <PriceFields value={price} onChange={setPrice} isOwner={isOwner} />
          <Field label="Team logins allowed" hint="0 to 20.">
            <Input name="seats" type="number" inputMode="numeric" min={0} max={20} required value={seats} onChange={(e) => setSeats(e.target.value)} />
          </Field>
          <SettingsGroup>
            <SettingsRow
              icon={<SlidersHorizontal />}
              label="Catalogue access"
              value={catalogueRowValue}
              badge={<Badge className="shrink-0">Customise</Badge>}
              onClick={() => setTab('catalogue')}
              aria-haspopup="false"
              disabled={busy}
            />
          </SettingsGroup>
        </div>

        <div id={`${tabUid}-panel-catalogue`} role="tabpanel" aria-labelledby={`${tabUid}-tab-catalogue`} hidden={tab !== 'catalogue'} className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-field border border-line bg-tint/50 px-3.5 py-2">
            <p className="text-sm text-ink-2">
              Brands: <span className="font-semibold text-ink" translate="no">{brandNames(draft.brands) || 'None'}</span>
            </p>
            <button type="button" onClick={() => setTab('setup')} className="inline-flex min-h-11 items-center text-[13px] font-semibold text-primary hover:underline">
              Change in Setup
            </button>
          </div>
          {indexError ? (
            <div role="alert" className="flex flex-col items-start gap-3 rounded-card border border-line bg-tint/60 p-4">
              <p className="text-sm text-ink-2">{indexError}</p>
              <Button variant="outline" size="sm" className="hit-44" onClick={reloadIndex}>
                Try again
              </Button>
            </div>
          ) : !index || indexLoading ? (
            <div className="flex flex-col gap-4">
              <SkeletonChips count={4} />
              <SkeletonRows count={5} thumb label="Loading catalogue products" />
            </div>
          ) : (
            <DealerCatalogueAccessPicker index={index} draft={draft} onChange={setDraft} showBrands={false} onPriceErrorChange={setPriceError} />
          )}
        </div>
      </form>
    </FloatingDialog>
  );
}
