'use client';

import { useState, useTransition } from 'react';
import { Clock3, Loader2, UserPlus } from 'lucide-react';
import { DealerAvatar } from '@/components/dealer/dealer-avatar';
import { IssuedInvitePanel } from '@/components/dealer/issued-invite';
import { PhotoField } from '@/components/dealer/photo-field';
import { Sheet } from '@/components/sheet';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardContent } from '@/components/ui/card';
import { ConfirmButton } from '@/components/confirm-button';
import { Field, Input, Select } from '@/components/ui/form';
import { MARKUP_LIMITS, MAX_SEATS, STAFF_PRICE_LABEL, type DealerTeam, type IssuedInvite, type PricePolicy } from '@/lib/dealer/shared';
import type { ActionResult } from '@/lib/utils';
import { inviteTeamMember, requestTeamSeats, resetTeamPhone, setTeamMemberActive, setTeamMemberPricing } from './actions';

type Member = DealerTeam['staff'][number];
const OFFLINE = { ok: false as const, error: 'No connection. Check the network and try again.' };
const until = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

function stateOf(m: Member) {
  if (m.approval_status === 'PENDING') return 'Not active yet';
  if (m.blocked) return 'Switched off by INDFURN';
  if (!m.is_active) return 'Switched off';
  if (!m.device) return 'No phone registered';
  return m.activated_at ? 'Active' : 'Approved, not activated yet';
}

export function TeamView({ team, firm, ownerName, photos, logo }: { team: DealerTeam; firm: string; ownerName: string; photos: Record<string, string>; logo: string | null }) {
  const [inviting, setInviting] = useState(false);
  /** A new code is shown once: it cannot be read again after the sheet closes. */
  const [issued, setIssued] = useState<IssuedInvite | null>(null);
  const free = Math.max(0, team.max_sub_users - team.seats_used);
  const staff = team.staff.filter((m) => m.approval_status !== 'REJECTED');

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted tabular-nums">
          {team.max_sub_users === 0 ? 'Your firm has no team logins yet.' : `${team.seats_used} of ${team.max_sub_users} team logins used`}
        </p>
        {free > 0 ? (
          <Button type="button" onClick={() => setInviting(true)}>
            <UserPlus aria-hidden /> Invite person
          </Button>
        ) : null}
      </div>

      {staff.map((m) => (
        <MemberCard key={m.id} member={m} photo={m.avatar_path ? (photos[m.avatar_path] ?? null) : null} logo={logo} options={team.options} onCode={(code) => setIssued({ ...code, mobile: m.mobile ?? '', firm })} />
      ))}

      {team.invites.length ? (
        <section aria-labelledby="invites-h" className="flex flex-col gap-2">
          <h2 id="invites-h" className="text-sm font-semibold">
            Open invites
          </h2>
          <ul className="divide-y divide-line rounded-card border border-line bg-surface">
            {team.invites.map((i) => (
              <li key={i.mobile} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 text-sm">
                <span className="min-w-0 break-words">
                  {i.name}, <span className="tabular-nums">{i.mobile}</span>
                </span>
                <span className="text-muted">Ends {until.format(new Date(i.expires_at))}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <Seats team={team} />

      <Sheet open={inviting} onClose={() => setInviting(false)} title="Invite person" note="They register on their own phone, then INDFURN verifies and activates the login.">
        <InviteForm firm={firm} ownerName={ownerName} />
      </Sheet>
      <Sheet open={issued !== null} onClose={() => setIssued(null)} title="New phone code" note="Their old phone is signed out. This code is shown once." focusField={false}>
        {issued ? <IssuedInvitePanel invite={issued} kind="REINSTALL" from={ownerName} /> : null}
      </Sheet>
    </>
  );
}

function InviteForm({ firm, ownerName }: { firm: string; ownerName: string }) {
  const [form, setForm] = useState({ name: '', mobile: '' });
  const [error, setError] = useState<string | null>(null);
  const [invite, setInvite] = useState<IssuedInvite | null>(null);
  const [busy, start] = useTransition();

  if (invite) return <IssuedInvitePanel invite={invite} kind="STAFF" from={ownerName} />;
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await inviteTeamMember(form).catch(() => OFFLINE);
          if (res.ok) setInvite({ ...res.data, firm });
          else setError(res.error);
        });
      }}
    >
      <Field label="Their name">
        <Input name="name" required maxLength={100} autoComplete="off" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
      </Field>
      <Field label="Mobile number" hint="They type this number to register.">
        <Input name="mobile" type="tel" inputMode="tel" required maxLength={20} autoComplete="off" value={form.mobile} onChange={(e) => setForm((f) => ({ ...f, mobile: e.target.value }))} />
      </Field>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" disabled={busy}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Create invite
      </Button>
    </form>
  );
}

function useRun() {
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const run = <T extends ActionResult<unknown> | ActionResult>(action: () => Promise<T>, done?: (result: T) => void) => {
    setError(null);
    start(async () => {
      const res = await action().catch(() => OFFLINE as T);
      if (!res.ok) setError(res.error);
      else done?.(res);
    });
  };
  return { error, busy, run };
}

function MemberCard({ member: m, photo, logo, options, onCode }: { member: Member; photo: string | null; logo: string | null; options: PricePolicy[]; onCode: (code: { code: string; token: string; expiresAt: string }) => void }) {
  const { error, busy, run } = useRun();
  const pending = m.approval_status === 'PENDING';
  const heading = (
    <>
      <h2 className="text-base font-semibold break-words">{m.name}</h2>
      <p className="text-sm text-muted tabular-nums">
        {m.code}
        {m.mobile ? `, ${m.mobile}` : ''}
      </p>
      {pending ? null : <p className="text-sm font-medium text-ink-2">{stateOf(m)}</p>}
    </>
  );
  const newPhone = (
    <ConfirmButton
      type="button"
      variant="outline"
      busy={busy}
      confirmLabel="Tap again: signs out their phone"
      onConfirm={() =>
        run(
          () => resetTeamPhone(m.id),
          (res) => {
            if (res.ok) onCode(res.data);
          },
        )
      }
    >
      New phone
    </ConfirmButton>
  );

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        {m.photo_folder && m.is_active ? (
          <PhotoField profileId={m.id} folder={m.photo_folder} name={m.name} src={photo} logo={logo} className="size-16 text-lg">
            {heading}
          </PhotoField>
        ) : (
          <div className="flex items-center gap-4">
            <DealerAvatar name={m.name} photo={photo} logo={logo} className="size-16 text-lg" />
            <div className="min-w-0 flex-1">{heading}</div>
          </div>
        )}

        {pending ? (
          <div className="flex flex-col items-start gap-1.5 rounded-field bg-tint px-3 py-3">
            <Badge className="border-accent/35 bg-surface text-accent-strong">
              <Clock3 className="size-3.5" aria-hidden /> Pending INDFURN approval
            </Badge>
            <p className="text-sm text-pretty text-ink-2">Our INDFURN manager will verify and activate this login shortly.</p>
          </div>
        ) : null}

        {m.blocked ? (
          <p className="text-sm text-muted">Ask your salesperson to switch this login on.</p>
        ) : (
          <>
            {/* Keyed on the saved values, so the form follows what the database now holds. */}
            {m.is_active ? <PricingForm key={`${m.policy}-${m.markup_pct ?? ''}`} member={m} options={options} /> : null}
            <div className="flex flex-wrap gap-2">
              {m.is_active ? (
                <>
                  {newPhone}
                  {/* The database switches off approved logins only; INDFURN rejects a waiting one. */}
                  {pending ? null : (
                    <ConfirmButton type="button" variant="ghost" busy={busy} confirmLabel="Tap again to switch off" onConfirm={() => run(() => setTeamMemberActive(m.id, false))}>
                      Switch off
                    </ConfirmButton>
                  )}
                </>
              ) : (
                <Button type="button" variant="outline" disabled={busy} onClick={() => run(() => setTeamMemberActive(m.id, true))}>
                  {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Switch on
                </Button>
              )}
            </div>
          </>
        )}
        {error ? <Alert tone="error">{error}</Alert> : null}
      </CardContent>
    </Card>
  );
}

function PricingForm({ member: m, options }: { member: Member; options: PricePolicy[] }) {
  const { error, busy, run } = useRun();
  const saved = { policy: m.policy, markup: m.markup_pct == null ? '' : String(m.markup_pct) };
  const [form, setForm] = useState(saved);
  const changed = form.policy !== saved.policy || (form.policy === 'MARKUP' && form.markup !== saved.markup);
  // A choice the firm has since lost is still shown, so the select never claims something else.
  const choices = options.includes(m.policy) ? options : [...options, m.policy];

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => setTeamMemberPricing({ id: m.id, policy: form.policy, markup: form.policy === 'MARKUP' && form.markup ? Number(form.markup) : null }));
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Prices they see" className="min-w-52 flex-1">
          <Select name="policy" value={form.policy} onChange={(e) => setForm((f) => ({ ...f, policy: e.target.value as PricePolicy }))}>
            {choices.map((p) => (
              <option key={p} value={p} disabled={!options.includes(p)}>
                {STAFF_PRICE_LABEL[p]}
              </option>
            ))}
          </Select>
        </Field>
        {form.policy === 'MARKUP' ? (
          <Field label="Markup %" className="w-28">
            <Input name="markup" type="number" inputMode="decimal" required min={MARKUP_LIMITS.min} max={MARKUP_LIMITS.max} step="0.01" value={form.markup} onChange={(e) => setForm((f) => ({ ...f, markup: e.target.value }))} />
          </Field>
        ) : null}
        {changed ? (
          <Button type="submit" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Save prices
          </Button>
        ) : null}
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
    </form>
  );
}

function Seats({ team }: { team: DealerTeam }) {
  const { error, busy, run } = useRun();
  const [seats, setSeats] = useState(Math.min(MAX_SEATS, team.max_sub_users + 1));

  if (team.seats_requested != null) return <p className="text-sm text-muted">You asked for {team.seats_requested} team logins. INDFURN will confirm.</p>;
  if (team.max_sub_users >= MAX_SEATS) return null;
  return (
    <form
      className="flex flex-col gap-3 border-t border-line pt-5"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => requestTeamSeats(seats));
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Need more team logins?" className="w-48">
          <Select name="seats" value={seats} onChange={(e) => setSeats(Number(e.target.value))}>
            {Array.from({ length: MAX_SEATS - team.max_sub_users }, (_, i) => team.max_sub_users + i + 1).map((n) => (
              <option key={n} value={n}>
                {n} in all
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" variant="outline" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Ask INDFURN
        </Button>
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
    </form>
  );
}
