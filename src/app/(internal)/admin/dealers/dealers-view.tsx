'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { refreshPendingCounts } from '@/components/pending-count';
import { Loader2, MessageCircle, Plus, Store } from 'lucide-react';
import { ConfirmButton } from '@/components/confirm-button';
import { Disclosure } from '@/components/ui/disclosure';
import { InviteSheet } from '@/components/dealer/invite-sheet';
import { IssuedInvitePanel } from '@/components/dealer/issued-invite';
import { Pills } from '@/components/filter-pills';
import { Sheet } from '@/components/sheet';
import { Button, buttonVariants } from '@/components/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Checkbox, Field, Input, Select } from '@/components/ui/form';
import {
  DEALER_BRANDS,
  DEALER_STATUSES,
  DEALER_STATUS_LABEL,
  MARKUP_LIMITS,
  PRICE_POLICIES,
  PRICE_POLICY_LABEL,
  brandNames,
  type DealerBlock,
  type DealerEnquiryRow,
  type DealerOverview,
  type DealerRecord,
  type DealerStaff,
  type IssuedInvite,
  type PricePolicy,
} from '@/lib/dealer/shared';
import type { PendingDealerStaff } from '@/lib/dealer/requests';
import { approvalMessage } from '@/lib/dealer/messages';
import { whatsappLink } from '@/lib/money';
import { getQrBaseUrl } from '@/lib/qr/base-url';
import type { Brand } from '@/lib/types';
import type { ActionResult } from '@/lib/utils';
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

export function DealersView({ overview, isOwner, enquiries }: { overview: DealerOverview; isOwner: boolean; enquiries: Record<string, DealerEnquiryRow[]> }) {
  const { salespeople, blocks } = overview;
  const router = useRouter();
  // A firm approved or rejected here leaves Pending at once (the refreshed list then has its new status).
  const [decided, setDecided] = useState<ReadonlySet<string>>(() => new Set());
  const dealers = overview.dealers.filter((d) => !(d.status === 'PENDING' && decided.has(d.id)));
  const settled = (orgId?: string) => {
    if (orgId) setDecided((prev) => new Set(prev).add(orgId));
    refreshPendingCounts();
    router.refresh();
  };
  const [filter, setFilter] = useState<string>(DEALER_STATUS_LABEL.PENDING);
  const [msg, setMsg] = useState<DealerMessage>(null);
  const team = useStaffDecision(setMsg);
  const [inviting, setInviting] = useState(false);
  const [approving, setApproving] = useState<DealerRecord | null>(null);
  const [pricingFor, setPricingFor] = useState<DealerRecord | null>(null);
  const [assigning, setAssigning] = useState<DealerRecord | null>(null);
  const [reinstall, setReinstall] = useState<IssuedInvite | null>(null);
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

  const run = (action: () => Promise<ActionResult>, done: string, decidedOrg?: string) =>
    start(async () => {
      setMsg(null);
      const res = await action().catch(() => OFFLINE);
      setMsg(res.ok ? { tone: 'ok', text: done } : { tone: 'error', text: res.error });
      if (res.ok) settled(decidedOrg);
    });

  const newCode = (d: DealerRecord, profileId = d.owner!.id, mobile = d.mobile) =>
    start(async () => {
      setMsg(null);
      const res = await createReinstallCode(profileId).catch(() => OFFLINE);
      if (res.ok) setReinstall({ ...res.data, mobile: mobile ?? '', firm: d.firm });
      else setMsg({ tone: 'error', text: res.error });
    });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Pills label="Dealer status" value={filter} options={DEALER_STATUSES.map((s) => DEALER_STATUS_LABEL[s])} counts={counts} onChange={setFilter} />
        <Button onClick={() => setInviting(true)}>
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
            const facts = [
              d.status === 'PENDING' ? null : d.allowed_brands.length ? brandNames(d.allowed_brands) : 'No brands',
              person ? `Salesperson: ${person}` : d.status === 'ACTIVE' || d.status === 'SUSPENDED' ? 'No salesperson assigned' : null,
              d.status === 'ACTIVE' || d.status === 'SUSPENDED' ? priceFact(d) : null,
              d.status === 'ACTIVE' || d.status === 'SUSPENDED' ? `Team logins allowed: ${d.max_sub_users}` : null,
              device ? `Phone: ${device.ua_summary ?? 'registered'}, since ${when.format(new Date(device.bound_at))}` : 'No phone registered',
              d.status === 'ACTIVE' && !d.owner?.activated_at ? 'Waiting for the dealer to set a password' : null,
              d.status === 'REVOKED' && !d.approved_at ? 'Registration rejected' : null,
            ].filter(Boolean);
            return (
              <li key={d.id}>
                <Card>
                  <CardContent className="flex flex-col gap-3">
                    <div className="min-w-0">
                      <p className="text-base font-semibold break-words">{d.firm}</p>
                      <p className="mt-0.5 text-sm text-ink-2">
                        <span className="tabular-nums" translate="no">
                          {d.dealer_code}
                        </span>
                        , {d.contact_name}
                        {d.mobile ? (
                          <>
                            ,{' '}
                            <a href={`tel:+91${d.mobile}`} className="font-medium underline underline-offset-4 tabular-nums">
                              {d.mobile}
                            </a>
                          </>
                        ) : null}
                      </p>
                      <ul className="mt-2 flex flex-col gap-0.5 text-[13px] text-muted">
                        {facts.map((f) => (
                          <li key={f}>{f}</li>
                        ))}
                      </ul>
                    </div>
                    {d.seats_requested != null && d.status !== 'REVOKED' ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-field bg-tint px-3 py-2">
                        <p className="text-sm">
                          Asks for <span className="font-semibold tabular-nums">{d.seats_requested}</span> team logins (has {d.max_sub_users}).
                        </p>
                        <div className="flex gap-2">
                          <Button size="sm" disabled={busy} onClick={() => run(() => decideSeatRequest(d.id, true), `${d.firm} now has ${d.seats_requested} team logins.`)}>
                            Allow
                          </Button>
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => decideSeatRequest(d.id, false), `Request from ${d.firm} declined.`)}>
                            Decline
                          </Button>
                        </div>
                      </div>
                    ) : null}
                    {d.status !== 'REVOKED' ? (
                      <div className="flex flex-wrap gap-2">
                        {d.status === 'PENDING' ? (
                          <>
                            <Button size="sm" disabled={busy} onClick={() => setApproving(d)}>
                              Approve
                            </Button>
                            <ConfirmButton size="sm" variant="outline" disabled={busy} confirmLabel="Tap again to reject" onConfirm={() => run(() => decideDealer({ approve: false, orgId: d.id }), `${d.firm} was rejected.`, d.id)}>
                              Reject
                            </ConfirmButton>
                          </>
                        ) : null}
                        {d.status === 'ACTIVE' || d.status === 'SUSPENDED' ? (
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => setPricingFor(d)}>
                            Prices
                          </Button>
                        ) : null}
                        {d.status === 'ACTIVE' || d.status === 'SUSPENDED' ? (
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => setAssigning(d)}>
                            {person ? 'Change salesperson' : 'Assign salesperson'}
                          </Button>
                        ) : null}
                        {d.status === 'ACTIVE' && d.mobile ? (
                          <a
                            href={whatsappLink(d.mobile, approvalMessage({ name: d.contact_name, firm: d.firm, partnerId: d.dealer_code, link: `${getQrBaseUrl()}/dealer/login`, activated: !!d.owner?.activated_at }))}
                            target="_blank"
                            rel="noreferrer"
                            className={buttonVariants({ size: 'sm', variant: 'outline' })}
                          >
                            <MessageCircle aria-hidden /> Send access message
                          </a>
                        ) : null}
                        {d.status === 'SUSPENDED' ? (
                          <Button size="sm" disabled={busy} onClick={() => run(() => setDealerStatus(d.id, 'ACTIVE'), `${d.firm} can sign in again.`)}>
                            Resume
                          </Button>
                        ) : null}
                        {d.owner && d.status !== 'SUSPENDED' ? (
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => newCode(d)}>
                            Re-install code
                          </Button>
                        ) : null}
                        {d.owner && device ? (
                          <ConfirmButton
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            confirmLabel="Tap again: they will need a new code"
                            onConfirm={() => run(() => resetDealerDevice(d.owner!.id), `Phone removed. Give ${d.firm} a re-install code to register again.`)}
                          >
                            Reset device
                          </ConfirmButton>
                        ) : null}
                        {d.status === 'ACTIVE' ? (
                          <ConfirmButton size="sm" variant="outline" disabled={busy} confirmLabel="Tap again to suspend" onConfirm={() => run(() => setDealerStatus(d.id, 'SUSPENDED'), `${d.firm} is suspended and signed out.`)}>
                            Suspend
                          </ConfirmButton>
                        ) : null}
                        {d.status !== 'PENDING' ? (
                          <ConfirmButton size="sm" variant="destructive" disabled={busy} confirmLabel="Tap again to revoke for good" onConfirm={() => run(() => setDealerStatus(d.id, 'REVOKED'), `${d.firm} is revoked and signed out.`)}>
                            Revoke
                          </ConfirmButton>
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
                              onActive={(active) => run(() => setDealerPersonActive(s.id, active), active ? `${s.name} can sign in again.` : `${s.name} is switched off and signed out.`)}
                              onReset={() => run(() => resetDealerDevice(s.id), `Phone removed. Give ${s.name} a re-install code to register again.`)}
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
      <Sheet open={!!assigning} onClose={() => setAssigning(null)} title="Assigned salesperson" note={assigning ? `${assigning.firm}, ${assigning.dealer_code}` : undefined} focusField={false}>
        {assigning ? (
          <SalespersonForm
            key={assigning.id}
            dealer={assigning}
            salespeople={salespeople}
            onDone={() => {
              setMsg({ tone: 'ok', text: `Salesperson saved for ${assigning.firm}.` });
              setAssigning(null);
              settled();
            }}
          />
        ) : null}
      </Sheet>
      <Sheet open={!!approving} onClose={() => setApproving(null)} title="Approve dealer" note={approving ? `${approving.firm}, ${approving.dealer_code}` : undefined} focusField={false}>
        {approving ? (
          <ApproveForm
            key={approving.id}
            dealer={approving}
            salespeople={salespeople}
            isOwner={isOwner}
            onDone={() => {
              setMsg(firmApproved(approving));
              setApproving(null);
              settled(approving.id);
            }}
          />
        ) : null}
      </Sheet>
      <Sheet open={!!pricingFor} onClose={() => setPricingFor(null)} title="Prices" note={pricingFor ? `${pricingFor.firm}, ${pricingFor.dealer_code}` : undefined} focusField={false}>
        {pricingFor ? (
          <PricingForm
            key={pricingFor.id}
            dealer={pricingFor}
            isOwner={isOwner}
            onDone={() => {
              setMsg({ tone: 'ok', text: `Prices saved for ${pricingFor.firm}.` });
              setPricingFor(null);
              settled();
            }}
          />
        ) : null}
      </Sheet>
      <Sheet open={!!reinstall} onClose={() => setReinstall(null)} title="Re-install code" note="For a new phone or a cleared browser." focusField={false}>
        {reinstall ? <IssuedInvitePanel key={reinstall.code} invite={reinstall} kind="REINSTALL" /> : null}
      </Sheet>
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
              <ConfirmButton size="sm" disabled={busy} confirmLabel="Tap again to approve" onConfirm={() => onDecide('APPROVE')}>
                Approve
              </ConfirmButton>
            ) : null}
            <ConfirmButton size="sm" variant="outline" disabled={busy} confirmLabel="Tap again to reject" onConfirm={() => onDecide('REJECT')}>
              Reject
            </ConfirmButton>
          </>
        ) : null}
        {pending && s.is_active ? null : s.is_active ? (
          <ConfirmButton size="sm" variant="outline" disabled={busy} confirmLabel="Tap again to switch off" onConfirm={() => onActive(false)}>
            Switch off
          </ConfirmButton>
        ) : (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => onActive(true)}>
            Switch on
          </Button>
        )}
        <Button size="sm" variant="outline" disabled={busy} onClick={onCode}>
          Re-install code
        </Button>
        {s.device ? (
          <ConfirmButton size="sm" variant="outline" disabled={busy} confirmLabel="Tap again: they will need a new code" onConfirm={onReset}>
            Reset device
          </ConfirmButton>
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

function SalespersonForm({ dealer, salespeople, onDone }: { dealer: DealerRecord; salespeople: DealerOverview['salespeople']; onDone: () => void }) {
  const [salespersonId, setSalesperson] = useState(salespeople.some((p) => p.id === dealer.salesperson_id) ? dealer.salesperson_id! : '');
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        if (!salespersonId) return setError('Choose the assigned salesperson');
        start(async () => {
          const res = await setDealerSalesperson(dealer.id, salespersonId).catch(() => OFFLINE);
          if (res.ok) onDone();
          else setError(res.error);
        });
      }}
    >
      <SalespersonField value={salespersonId} onChange={setSalesperson} salespeople={salespeople} />
      <p className="text-sm text-pretty text-muted">The dealer sees this person as their INDFURN contact, and their enquiries and complaints go to them.</p>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" disabled={busy}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Save salesperson
      </Button>
    </form>
  );
}

function PricingForm({ dealer, isOwner, onDone }: { dealer: DealerRecord; isOwner: boolean; onDone: () => void }) {
  const [form, setForm] = useState(() => priceForm(dealer));
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await setDealerPricing(dealer.id, priceInput(form)).catch(() => OFFLINE);
          if (res.ok) onDone();
          else setError(res.error);
        });
      }}
    >
      <PriceFields value={form} onChange={setForm} isOwner={isOwner} />
      <p className="text-sm text-pretty text-muted">Applies to the firm at once. Team logins can never see more than the firm does.</p>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" disabled={busy || (form.policy === 'DP' && !isOwner)}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Save prices
      </Button>
    </form>
  );
}

/** Also the approval sheet of /pending's Dealers tab. */
export function ApproveForm({ dealer, salespeople, isOwner, onDone }: { dealer: DealerRecord; salespeople: DealerOverview['salespeople']; isOwner: boolean; onDone: () => void }) {
  const [price, setPrice] = useState(() => priceForm(dealer));
  const [brands, setBrands] = useState<Brand[]>(() => [...new Set<Brand>([...dealer.allowed_brands, 'GENERAL'])]);
  const [salespersonId, setSalesperson] = useState(salespeople.some((p) => p.id === dealer.salesperson_id) ? dealer.salesperson_id! : '');
  const [seats, setSeats] = useState('2');
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await decideDealer({
            approve: true,
            orgId: dealer.id,
            brands,
            salespersonId,
            seats: Number(seats),
            ...(price.policy === 'DP' && !isOwner ? {} : { pricing: priceInput(price) }),
          }).catch(() => OFFLINE);
          if (res.ok) onDone();
          else setError(res.error);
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
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" disabled={busy}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Approve dealer
      </Button>
    </form>
  );
}
