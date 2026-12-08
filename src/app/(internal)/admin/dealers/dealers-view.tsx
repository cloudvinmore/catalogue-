'use client';

import { useState, useTransition } from 'react';
import { Loader2, MessageCircle, Plus, Store } from 'lucide-react';
import { ConfirmButton } from '@/components/confirm-button';
import { InviteSheet, IssuedInvitePanel } from '@/components/dealer/invite-sheet';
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
  brandNames,
  type DealerBlock,
  type DealerOverview,
  type DealerRecord,
  type IssuedInvite,
} from '@/lib/dealer/shared';
import { whatsappLink } from '@/lib/money';
import { getQrBaseUrl } from '@/lib/qr/base-url';
import type { Brand } from '@/lib/types';
import type { ActionResult } from '@/lib/utils';
import { createReinstallCode, decideDealer, resetDealerDevice, setDealerStatus } from './actions';

const when = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const REASON: Record<DealerBlock['reason'], string> = {
  other_device: 'Sign-in from another phone refused',
  no_key: 'Sign-in from an unregistered browser refused',
  shared_not_allowed: 'Sign-in from a showroom tablet refused',
  unregistered_session: 'Old session ended',
};
const OFFLINE = { ok: false as const, error: 'No connection. Check the network and try again.' };

type Message = { tone: 'ok' | 'error'; text: string } | null;

export function DealersView({ overview }: { overview: DealerOverview }) {
  const { dealers, salespeople, blocks } = overview;
  const [filter, setFilter] = useState<string>(DEALER_STATUS_LABEL.PENDING);
  const [msg, setMsg] = useState<Message>(null);
  const [inviting, setInviting] = useState(false);
  const [approving, setApproving] = useState<DealerRecord | null>(null);
  const [reinstall, setReinstall] = useState<IssuedInvite | null>(null);
  const [busy, start] = useTransition();

  const counts = Object.fromEntries(DEALER_STATUSES.map((s) => [DEALER_STATUS_LABEL[s], dealers.filter((d) => d.status === s).length]));
  const shown = dealers.filter((d) => DEALER_STATUS_LABEL[d.status] === filter);

  const run = (action: () => Promise<ActionResult>, done: string) =>
    start(async () => {
      setMsg(null);
      const res = await action().catch(() => OFFLINE);
      setMsg(res.ok ? { tone: 'ok', text: done } : { tone: 'error', text: res.error });
    });

  const newCode = (d: DealerRecord) =>
    start(async () => {
      setMsg(null);
      const res = await createReinstallCode(d.owner!.id).catch(() => OFFLINE);
      if (res.ok) setReinstall({ ...res.data, mobile: d.mobile ?? '', firm: d.firm });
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
      <div aria-live="polite">{msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}</div>

      {shown.length ? (
        <ul className="flex flex-col gap-3">
          {shown.map((d) => {
            const device = d.owner?.device ?? null;
            const person = salespeople.find((p) => p.id === d.salesperson_id)?.name;
            const facts = [
              d.status === 'PENDING' ? null : d.allowed_brands.length ? brandNames(d.allowed_brands) : 'No brands',
              person ? `Salesperson: ${person}` : null,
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
                    {d.status !== 'REVOKED' ? (
                      <div className="flex flex-wrap gap-2">
                        {d.status === 'PENDING' ? (
                          <>
                            <Button size="sm" disabled={busy} onClick={() => setApproving(d)}>
                              Approve
                            </Button>
                            <ConfirmButton size="sm" variant="outline" disabled={busy} confirmLabel="Tap again to reject" onConfirm={() => run(() => decideDealer({ approve: false, orgId: d.id }), `${d.firm} was rejected.`)}>
                              Reject
                            </ConfirmButton>
                          </>
                        ) : null}
                        {d.status === 'ACTIVE' && d.mobile ? (
                          <a
                            href={whatsappLink(d.mobile, `INDFURN dealer access granted for ${d.firm}.\nDealer ID: ${d.dealer_code}\nOpen on your registered phone: ${getQrBaseUrl()}/dealer/login`)}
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
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      ) : (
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

      <InviteSheet open={inviting} onClose={() => setInviting(false)} />
      <Sheet open={!!approving} onClose={() => setApproving(null)} title="Approve dealer" note={approving ? `${approving.firm}, ${approving.dealer_code}` : undefined} focusField={false}>
        {approving ? (
          <ApproveForm
            key={approving.id}
            dealer={approving}
            salespeople={salespeople}
            onDone={() => {
              setMsg({ tone: 'ok', text: `${approving.firm} is approved. Send the access message from the Active list.` });
              setApproving(null);
            }}
          />
        ) : null}
      </Sheet>
      <Sheet open={!!reinstall} onClose={() => setReinstall(null)} title="Re-install code" note="For a new phone or a cleared browser." focusField={false}>
        {reinstall ? <IssuedInvitePanel key={reinstall.code} invite={reinstall} /> : null}
      </Sheet>
    </div>
  );
}

function ApproveForm({ dealer, salespeople, onDone }: { dealer: DealerRecord; salespeople: DealerOverview['salespeople']; onDone: () => void }) {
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
          const res = await decideDealer({ approve: true, orgId: dealer.id, brands, salespersonId, seats: Number(seats) }).catch(() => OFFLINE);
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
      <Field label="INDFURN salesperson">
        <Select name="salesperson" required value={salespersonId} onChange={(e) => setSalesperson(e.target.value)}>
          <option value="">Choose…</option>
          {salespeople.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Team logins allowed" hint="0 to 20. Dealer team logins arrive in a later update.">
        <Input name="seats" type="number" inputMode="numeric" min={0} max={20} required value={seats} onChange={(e) => setSeats(e.target.value)} />
      </Field>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" disabled={busy}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Approve dealer
      </Button>
    </form>
  );
}
