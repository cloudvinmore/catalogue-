'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { refreshPendingCounts } from '@/components/pending-count';
import { Loader2, MessageCircle, Plus, Store } from 'lucide-react';
import { ConfirmButton } from '@/components/confirm-button';
import { Disclosure } from '@/components/ui/disclosure';
import { InviteSheet } from '@/components/dealer/invite-sheet';
import { IssuedInvitePanel } from '@/components/dealer/issued-invite';
import { Pills } from '@/components/filter-pills';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Checkbox, Field, Input, Select } from '@/components/ui/form';
import {
  DEALER_BRANDS,
  DEALER_STATUSES,
  DEALER_STATUS_LABEL,
  MARKUP_LIMITS,
  PRICE_POLICIES,
  PRICE_POLICY_LABEL,
  type DealerBlock,
  type DealerEnquiryRow,
  type DealerOverview,
  type DealerRecord,
  type DealerStaff,
  type DealerStatus,
  type IssuedInvite,
  type PricePolicy,
} from '@/lib/dealer/shared';
import type { PendingDealerStaff } from '@/lib/dealer/requests';
import { approvalMessage } from '@/lib/dealer/messages';
import { whatsappLink } from '@/lib/money';
import { getQrBaseUrl } from '@/lib/qr/base-url';
import type { Brand } from '@/lib/types';
import { cn, type ActionResult } from '@/lib/utils';
import { DealerNotice, PendingStaffList, firmApproved, useStaffDecision, type DealerMessage } from './staff-approval';
import { createReinstallCode, decideDealer, decideSeatRequest, resetDealerDevice, setDealerPersonActive, setDealerPricing, setDealerSalesperson, setDealerStatus } from './actions';

const when = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const REASON: Record<DealerBlock['reason'], string> = {
  other_device: 'Sign-in from another phone refused',
  no_key: 'Sign-in from an unregistered browser refused',
  shared_not_allowed: 'Sign-in from a showroom tablet refused',
  unregistered_session: 'Old session ended',
};
const OFFLINE = { ok: false as const, error: 'No connection. Check the network and try again.' };

type PriceForm = { policy: PricePolicy; markup: string };
const priceForm = (d: DealerRecord): PriceForm => ({ policy: d.pricing?.policy ?? 'NO_PRICE', markup: d.pricing?.markup_pct == null ? '' : String(d.pricing.markup_pct) });
const priceInput = (f: PriceForm) => ({ policy: f.policy, markup: f.policy === 'MARKUP' && f.markup ? Number(f.markup) : null });
const priceFact = (d: DealerRecord) => {
  const { policy, markup } = priceInput(priceForm(d));
  return markup == null ? `Prices: ${PRICE_POLICY_LABEL[policy]}` : `Prices: dealer price plus ${markup}% (+ GST)`;
};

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

const STATUS_DOT: Record<DealerStatus, string> = { PENDING: 'bg-accent', ACTIVE: 'bg-ok', SUSPENDED: 'bg-muted', REVOKED: 'bg-danger' };

function StatusPill({ status }: { status: DealerStatus }) {
  return (
    <Badge className="shrink-0">
      <span className={cn('size-1.5 rounded-full', STATUS_DOT[status])} aria-hidden />
      {DEALER_STATUS_LABEL[status]}
    </Badge>
  );
}

/** One confirmation for every action that signs someone out or cannot be undone. */
type Ask = {
  title: string;
  note: string;
  label: string;
  destructive?: boolean;
  action: () => Promise<ActionResult>;
  done: string;
  patch?: { id: string; changes: Partial<DealerRecord> };
};

export function DealersView({ overview, isOwner, enquiries, intro, tools }: { overview: DealerOverview; isOwner: boolean; enquiries: Record<string, DealerEnquiryRow[]>; intro: React.ReactNode; tools: React.ReactNode }) {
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
  const [filter, setFilter] = useState<string>(DEALER_STATUS_LABEL.PENDING);
  const [msg, setMsg] = useState<DealerMessage>(null);
  const team = useStaffDecision(setMsg);
  const [inviting, setInviting] = useState(false);
  const approving = useTarget<DealerRecord>();
  const pricingFor = useTarget<DealerRecord>();
  const assigning = useTarget<DealerRecord>();
  const reinstall = useTarget<IssuedInvite>();
  const confirming = useTarget<Ask>();
  const [busy, start] = useTransition();

  // Team logins waiting for INDFURN belong to trading firms; they are listed under Pending with the new registrations.
  // The same rule as pendingStaff() in lib/dealer/requests.ts (server only).
  const waiting: PendingDealerStaff[] = team.open(
    dealers
      .filter((d) => d.status === 'ACTIVE')
      .flatMap((firm) => (firm.staff ?? []).filter((s) => s.approval_status === 'PENDING' && s.is_active).map((member) => ({ firm, member }))),
  );
  const onPending = filter === DEALER_STATUS_LABEL.PENDING;
  const counts = Object.fromEntries(DEALER_STATUSES.map((s) => [DEALER_STATUS_LABEL[s], dealers.filter((d) => d.status === s).length]));
  counts[DEALER_STATUS_LABEL.PENDING] += waiting.length;
  const shown = dealers.filter((d) => DEALER_STATUS_LABEL[d.status] === filter);

  /** Runs one server action. A success updates the list from what was just confirmed, then asks the server for the real rows. */
  const run = (action: () => Promise<ActionResult>, done: string, opts?: { patch?: { id: string; changes: Partial<DealerRecord> }; after?: () => void }) =>
    start(async () => {
      setMsg(null);
      const res = await action().catch(() => OFFLINE);
      setMsg(res.ok ? { tone: 'ok', text: done } : { tone: 'error', text: res.error });
      if (res.ok) {
        if (opts?.patch) patch(opts.patch.id, opts.patch.changes);
        settled();
      }
      opts?.after?.();
    });

  const ask = (a: Ask) => confirming.show(a);

  const newCode = (d: DealerRecord, profileId = d.owner!.id, mobile = d.mobile) =>
    start(async () => {
      setMsg(null);
      const res = await createReinstallCode(profileId).catch(() => OFFLINE);
      if (res.ok) reinstall.show({ ...res.data, mobile: mobile ?? '', firm: d.firm });
      else setMsg({ tone: 'error', text: res.error });
    });

  return (
    <div className="flex flex-col gap-4">
      {/* Phones: Invite dealer full width on top, Trace ref code and Inspect screenshot as a two-column row under it. From sm: the title with the two tools beside it, Invite dealer next to the status pills. */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        {intro}
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap [&>button]:max-sm:w-full">
          <Button className="col-span-2 sm:hidden" onClick={() => setInviting(true)}>
            <Plus aria-hidden /> Invite dealer
          </Button>
          {tools}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Pills label="Dealer status" value={filter} options={DEALER_STATUSES.map((s) => DEALER_STATUS_LABEL[s])} counts={counts} onChange={setFilter} />
        <Button className="max-sm:hidden" onClick={() => setInviting(true)}>
          <Plus aria-hidden /> Invite dealer
        </Button>
      </div>
      <DealerNotice message={msg} />

      {onPending && waiting.length ? (
        <section aria-labelledby="team-h" className="flex flex-col gap-2">
          <h2 id="team-h" className="text-sm font-semibold">
            Team logins waiting for approval ({waiting.length})
          </h2>
          <PendingStaffList people={waiting} busy={team.busy} decide={team.decide} />
          {shown.length ? <h2 className="mt-2 text-sm font-semibold">New firms</h2> : null}
        </section>
      ) : null}

      {shown.length ? (
        <ul className="flex flex-col gap-3">
          {shown.map((d) => {
            const device = d.owner?.device ?? null;
            const person = salespeople.find((p) => p.id === d.salesperson_id)?.name;
            const live = d.status === 'ACTIVE' || d.status === 'SUSPENDED';
            const brandList = DEALER_BRANDS.filter((b) => d.allowed_brands.includes(b.value));
            const facts = [
              live ? priceFact(d) : null,
              live ? `Team logins allowed: ${d.max_sub_users}` : null,
              device ? `Phone: ${device.ua_summary ?? 'registered'}, since ${when.format(new Date(device.bound_at))}` : 'No phone registered',
              d.status === 'ACTIVE' && !d.owner?.activated_at ? 'Waiting for the dealer to set a password' : null,
              d.status === 'REVOKED' && !d.approved_at ? 'Registration rejected' : null,
            ].filter(Boolean);
            const canReinstall = !!d.owner && d.status !== 'SUSPENDED';
            const canReset = !!d.owner && !!device;
            return (
              <li key={d.id}>
                <Card>
                  <CardContent className="flex flex-col gap-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-base font-semibold break-words">{d.firm}</p>
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-2">
                          <span className="rounded-tag bg-tint px-1.5 py-0.5 text-xs font-semibold tabular-nums" translate="no">
                            {d.dealer_code}
                          </span>
                          {d.contact_name ? <span className="break-words">{d.contact_name}</span> : null}
                          {d.mobile ? (
                            <a href={`tel:+91${d.mobile}`} className="hit-44 font-medium underline underline-offset-4 tabular-nums">
                              {d.mobile}
                            </a>
                          ) : null}
                        </p>
                      </div>
                      <StatusPill status={d.status} />
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {d.status === 'PENDING' ? null : brandList.length ? (
                        brandList.map((b) => (
                          <Badge key={b.value} translate="no">
                            {b.label}
                          </Badge>
                        ))
                      ) : (
                        <Badge className="text-muted">No brands</Badge>
                      )}
                      {person ? <Badge className="bg-surface">Salesperson: {person}</Badge> : live ? <Badge className="border-accent/40 bg-accent/10">No salesperson assigned</Badge> : null}
                    </div>

                    <ul className="flex flex-col gap-0.5 text-[13px] text-muted">
                      {facts.map((f) => (
                        <li key={f}>{f}</li>
                      ))}
                    </ul>

                    {d.seats_requested != null && d.status !== 'REVOKED' ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-field bg-tint px-3 py-2">
                        <p className="text-sm">
                          Asks for <span className="font-semibold tabular-nums">{d.seats_requested}</span> team logins (has {d.max_sub_users}).
                        </p>
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            className="hit-44"
                            disabled={busy}
                            onClick={() => run(() => decideSeatRequest(d.id, true), `${d.firm} now has ${d.seats_requested} team logins.`, { patch: { id: d.id, changes: { max_sub_users: d.seats_requested!, seats_requested: null } } })}
                          >
                            Allow
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="hit-44"
                            disabled={busy}
                            onClick={() => run(() => decideSeatRequest(d.id, false), `Request from ${d.firm} declined.`, { patch: { id: d.id, changes: { seats_requested: null } } })}
                          >
                            Decline
                          </Button>
                        </div>
                      </div>
                    ) : null}

                    {d.status !== 'REVOKED' ? (
                      <div className="flex flex-col gap-3 border-t border-line pt-3.5">
                        <div className="flex flex-wrap gap-2">
                          {d.status === 'PENDING' ? (
                            <>
                              <Button size="sm" className="hit-44" disabled={busy} onClick={() => approving.show(d)}>
                                Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="hit-44 text-danger"
                                disabled={busy}
                                onClick={() =>
                                  ask({
                                    title: 'Reject this registration?',
                                    note: `${d.firm} will not get access. Use Approve instead if the details are right.`,
                                    label: 'Reject registration',
                                    destructive: true,
                                    action: () => decideDealer({ approve: false, orgId: d.id }),
                                    done: `${d.firm} was rejected.`,
                                    patch: { id: d.id, changes: { status: 'REVOKED' } },
                                  })
                                }
                              >
                                Reject
                              </Button>
                            </>
                          ) : null}
                          {d.status === 'SUSPENDED' ? (
                            <Button size="sm" className="hit-44" disabled={busy} onClick={() => run(() => setDealerStatus(d.id, 'ACTIVE'), `${d.firm} can sign in again.`, { patch: { id: d.id, changes: { status: 'ACTIVE' } } })}>
                              Resume
                            </Button>
                          ) : null}
                          {live ? (
                            <>
                              <Button size="sm" variant="outline" className="hit-44" disabled={busy} onClick={() => pricingFor.show(d)}>
                                Prices
                              </Button>
                              <Button size="sm" variant="outline" className="hit-44" disabled={busy} onClick={() => assigning.show(d)}>
                                {person ? 'Change salesperson' : 'Assign salesperson'}
                              </Button>
                            </>
                          ) : null}
                          {d.status === 'ACTIVE' && d.mobile ? (
                            <a
                              href={whatsappLink(d.mobile, approvalMessage({ name: d.contact_name, firm: d.firm, partnerId: d.dealer_code, link: `${getQrBaseUrl()}/dealer/login`, activated: !!d.owner?.activated_at }))}
                              target="_blank"
                              rel="noreferrer"
                              className={buttonVariants({ size: 'sm', variant: 'outline', className: 'hit-44' })}
                            >
                              <MessageCircle aria-hidden /> Send access message
                            </a>
                          ) : null}
                        </div>

                        {canReinstall || canReset || d.status !== 'PENDING' ? (
                          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                            <div className="flex flex-wrap gap-2">
                              {canReinstall ? (
                                <Button size="sm" variant="outline" className="hit-44" disabled={busy} onClick={() => newCode(d)}>
                                  New phone / Re-install
                                </Button>
                              ) : null}
                              {canReset ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="hit-44"
                                  disabled={busy}
                                  onClick={() =>
                                    ask({
                                      title: 'Reset device',
                                      note: 'Use when the phone is lost or stolen. It removes the registered phone and signs the dealer out. Their password stays as it is.',
                                      label: 'Reset device',
                                      action: () => resetDealerDevice(d.owner!.id),
                                      done: `Phone removed. Give ${d.firm} a New phone / Re-install code to register again.`,
                                      patch: { id: d.id, changes: { owner: { ...d.owner!, device: null } } },
                                    })
                                  }
                                >
                                  Reset device
                                </Button>
                              ) : null}
                            </div>
                            {d.status !== 'PENDING' ? (
                              <div className="flex flex-wrap gap-2">
                                {d.status === 'ACTIVE' ? (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="hit-44"
                                    disabled={busy}
                                    onClick={() =>
                                      ask({
                                        title: 'Suspend this dealer?',
                                        note: `${d.firm} is signed out at once and cannot sign in until you resume them.`,
                                        label: 'Suspend dealer',
                                        action: () => setDealerStatus(d.id, 'SUSPENDED'),
                                        done: `${d.firm} is suspended and signed out.`,
                                        patch: { id: d.id, changes: { status: 'SUSPENDED' } },
                                      })
                                    }
                                  >
                                    Suspend
                                  </Button>
                                ) : null}
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="hit-44 text-danger"
                                  disabled={busy}
                                  onClick={() =>
                                    ask({
                                      title: 'Revoke this dealer for good?',
                                      note: `${d.firm} loses access and is signed out. Their phone and team logins stop working.`,
                                      label: 'Revoke dealer',
                                      destructive: true,
                                      action: () => setDealerStatus(d.id, 'REVOKED'),
                                      done: `${d.firm} is revoked and signed out.`,
                                      patch: { id: d.id, changes: { status: 'REVOKED' } },
                                    })
                                  }
                                >
                                  Revoke
                                </Button>
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {(enquiries[d.id] ?? []).length ? (
                      <Disclosure label={`Recent enquiries (${enquiries[d.id].length})`}>
                        <ul className="divide-y divide-line">
                          {enquiries[d.id].map((e) => (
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
                    {/* `?? []`: before 031 the list has no team. */}
                    {(d.staff ?? []).length && d.status !== 'REVOKED' ? (
                      <Disclosure label={`Team (${d.staff.length}${waiting.some((w) => w.firm.id === d.id) ? `, ${waiting.filter((w) => w.firm.id === d.id).length} waiting for approval` : ''})`}>
                        <ul className="divide-y divide-line">
                          {d.staff.map((s) => (
                            <TeamRow
                              key={s.id}
                              member={s}
                              busy={busy || team.busy}
                              onDecide={(decision) => team.decide({ firm: d, member: s }, decision)}
                              canApprove={d.status === 'ACTIVE'}
                              onActive={(active) =>
                                run(() => setDealerPersonActive(s.id, active), active ? `${s.name} can sign in again.` : `${s.name} is switched off and signed out.`, {
                                  patch: { id: d.id, changes: { staff: d.staff.map((x) => (x.id === s.id ? { ...x, is_active: active } : x)) } },
                                })
                              }
                              onReset={() =>
                                ask({
                                  title: 'Reset device',
                                  note: `Use when ${s.name} lost the phone. It removes the registered phone and signs them out. Their password stays as it is.`,
                                  label: 'Reset device',
                                  action: () => resetDealerDevice(s.id),
                                  done: `Phone removed. Give ${s.name} a New phone / Re-install code to register again.`,
                                  patch: { id: d.id, changes: { staff: d.staff.map((x) => (x.id === s.id ? { ...x, device: null } : x)) } },
                                })
                              }
                              onCode={() => newCode(d, s.id, s.mobile)}
                            />
                          ))}
                        </ul>
                      </Disclosure>
                    ) : null}
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      ) : onPending && waiting.length ? null : (
        <EmptyState icon={<Store />} title={`No ${filter.toLowerCase()} dealers`}>
          {filter === DEALER_STATUS_LABEL.PENDING ? 'A registration appears here after a dealer uses an invite.' : null}
        </EmptyState>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Blocked dealer sign-ins, last 30 days</CardTitle>
        </CardHeader>
        <CardContent>
          {blocks.length ? (
            <ul className="divide-y divide-line">
              {blocks.map((b) => (
                <li key={b.id} className="py-2.5 text-sm first:pt-0 last:pb-0">
                  <p className="font-semibold break-words">{[b.firm ?? b.full_name, b.employee_code].filter(Boolean).join(', ')}</p>
                  <p className="text-ink-2">{REASON[b.reason]}</p>
                  <p className="text-xs break-words text-muted">{[when.format(new Date(b.created_at)), b.ua_summary, b.ip_hint].filter(Boolean).join(', ')}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Nothing has been blocked.</p>
          )}
        </CardContent>
      </Card>

      <InviteSheet open={inviting} onClose={() => setInviting(false)} salespeople={salespeople} />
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
            patch(d.id, { status: 'ACTIVE', allowed_brands: v.brands, salesperson_id: v.salespersonId, max_sub_users: v.seats, ...(v.pricing ? { pricing: v.pricing } : {}) });
            approving.hide();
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
            setMsg({ tone: 'ok', text: `Prices saved for ${d.firm}.` });
            patch(d.id, { pricing });
            pricingFor.hide();
            settled();
          }}
        />
      ) : null}
      {reinstall.item ? (
        <FloatingDialog
          key={reinstall.n}
          open={reinstall.open}
          onClose={reinstall.hide}
          title="New phone / Re-install"
          note="Use when the dealer changes phones, reinstalls the app, or needs to re-activate and set a new password."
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
                  run(a.action, a.done, { patch: a.patch, after: confirming.hide });
                }}
              >
                {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} {confirming.item.label}
              </Button>
            </DialogActions>
          }
        >
          <p className="text-sm text-ink-2">{confirming.item.destructive ? 'This cannot be undone from here.' : 'The dealer can register a phone again once you give them a New phone / Re-install code.'}</p>
        </FloatingDialog>
      ) : null}
    </div>
  );
}

function TeamRow({ member: s, busy, canApprove, onActive, onReset, onCode, onDecide }: { member: DealerStaff; busy: boolean; canApprove: boolean; onActive: (active: boolean) => void; onReset: () => void; onCode: () => void; onDecide: (decision: 'APPROVE' | 'REJECT') => void }) {
  const pending = s.approval_status === 'PENDING';
  const state = !s.is_active ? 'Switched off' : pending ? 'Waiting for INDFURN approval' : s.activated_at ? 'Active' : 'Not activated yet';
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <div>
        <p className="text-sm font-semibold break-words">
          {s.name}, <span className="tabular-nums" translate="no">{s.code}</span>
        </p>
        <p className="text-[13px] text-muted">
          {[state, s.mobile, s.device ? `Phone: ${s.device.ua_summary ?? 'registered'}` : 'No phone registered'].filter(Boolean).join(', ')}
        </p>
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

function PriceFields({ value, onChange, isOwner }: { value: PriceForm; onChange: (next: PriceForm) => void; isOwner: boolean }) {
  return (
    <>
      <Field label="Prices this firm sees" hint={isOwner ? undefined : 'Only the owner can give dealer price.'}>
        <Select name="policy" value={value.policy} onChange={(e) => onChange({ ...value, policy: e.target.value as PricePolicy })}>
          {PRICE_POLICIES.map((p) => (
            <option key={p} value={p} disabled={p === 'DP' && !isOwner}>
              {PRICE_POLICY_LABEL[p]}
              {p === 'DP' && !isOwner ? ' · owner only' : ''}
            </option>
          ))}
        </Select>
      </Field>
      {value.policy === 'MARKUP' ? (
        <Field label="Markup on dealer price, %">
          <Input name="markup" type="number" inputMode="decimal" required min={MARKUP_LIMITS.min} max={MARKUP_LIMITS.max} step="0.01" value={value.markup} onChange={(e) => onChange({ ...value, markup: e.target.value })} />
        </Field>
      ) : null}
    </>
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
      title="Prices"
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
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Save prices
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
        <PriceFields value={form} onChange={setForm} isOwner={isOwner} />
        <p className="text-sm text-pretty text-muted">Applies to the firm at once. Team logins can never see more than the firm does.</p>
      </form>
    </FloatingDialog>
  );
}

export type ApprovedValues = { brands: Brand[]; salespersonId: string; seats: number; /** null when the price option was left as it was. */ pricing: DealerRecord['pricing'] | null };

/** The approval dialog, also used by /pending's Dealers tab. */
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
  const [price, setPrice] = useState(() => priceForm(dealer));
  const [brands, setBrands] = useState<Brand[]>(() => [...new Set<Brand>([...dealer.allowed_brands, 'GENERAL'])]);
  const [salespersonId, setSalesperson] = useState(salespeople.some((p) => p.id === dealer.salesperson_id) ? dealer.salesperson_id! : '');
  const [seats, setSeats] = useState('2');
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const formId = useId();

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title="Approve dealer"
      note={`${dealer.firm}, ${dealer.dealer_code}. Choose what they may see, then approve.`}
      size="md"
      busy={busy}
      focusSelector={null}
      footer={
        <DialogFooter error={error}>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Approve dealer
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
            const keepPrice = price.policy === 'DP' && !isOwner;
            const res = await decideDealer({
              approve: true,
              orgId: dealer.id,
              brands,
              salespersonId,
              seats: Number(seats),
              ...(keepPrice ? {} : { pricing: priceInput(price) }),
            }).catch(() => OFFLINE);
            if (res.ok) {
              const input = priceInput(price);
              onDone({ brands, salespersonId, seats: Number(seats), pricing: keepPrice ? null : { policy: input.policy, markup_pct: input.markup } });
            } else setError(res.error);
          });
        }}
      >
        <fieldset className="flex flex-col">
          <legend className="mb-1 text-[13px] font-semibold text-ink-2">Brands this dealer may see</legend>
          {DEALER_BRANDS.map((b) => (
            <Checkbox
              key={b.value}
              className="min-h-11"
              label={<span translate="no">{b.label}</span>}
              checked={brands.includes(b.value)}
              onChange={(e) => setBrands((list) => (e.target.checked ? [...list, b.value] : list.filter((v) => v !== b.value)))}
            />
          ))}
        </fieldset>
        <SalespersonField value={salespersonId} onChange={setSalesperson} salespeople={salespeople} />
        <PriceFields value={price} onChange={setPrice} isOwner={isOwner} />
        <Field label="Team logins allowed" hint="0 to 20.">
          <Input name="seats" type="number" inputMode="numeric" min={0} max={20} required value={seats} onChange={(e) => setSeats(e.target.value)} />
        </Field>
      </form>
    </FloatingDialog>
  );
}
