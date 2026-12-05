'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronRight, Loader2 } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { ledgerRow } from '@/components/ledger';
import { Sheet } from '@/components/sheet';
import { PermissionSwitches } from '@/components/staff/permission-switches';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Disclosure } from '@/components/ui/disclosure';
import { Field, Select, Textarea } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { PERMISSIONS, TEAM_ROLES, canAddMarketing, defaultPermissions, effectivePermissions, type PermissionSet, type RequestRole } from '@/lib/auth/permissions';
import { ROLE_LABEL } from '@/lib/types';
import { password as passwordRule } from '@/lib/validation/employee';
import { Portrait } from '../admin/staff-media/portrait';
import { approveStaffRequest, rejectStaffRequest } from './actions';

export type PendingStaffRequest = {
  id: string;
  employee_code: string;
  full_name: string;
  designation: string | null;
  organisation: string | null;
  /** The reporting manager's department: the new person joins it. "Security" for a gate account. */
  department: string | null;
  target_role: RequestRole;
  managerName: string;
  phone: string | null;
  show_phone_on_card: boolean;
  avatarUrl: string | null;
};

/** Role defaults, with the department ceilings applied and cut down to what the manager approving holds (as on /team). */
function startingFlags(role: string, department: string | null, holder?: PermissionSet): PermissionSet {
  const eff = effectivePermissions(role, department, defaultPermissions(role));
  if (!holder) return eff;
  return Object.fromEntries(PERMISSIONS.map((k) => [k, eff[k] && (holder[k] || (k === 'manage_media' && holder.manage_products))])) as PermissionSet;
}

/**
 * "New Staff to Verify": a manager checks a person Graphics submitted, sets the role's switches and the first password, and
 * only then is the account created. `holder` is the manager's own flags (their ceiling); left out for the owner.
 */
export function StaffRequests({ requests, holder }: { requests: PendingStaffRequest[]; holder?: PermissionSet }) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const request = requests.find((r) => r.id === open) ?? null;

  function done(message: string) {
    setOpen(null);
    showFlash(message);
    refreshPendingCounts();
    router.refresh();
  }

  return (
    <>
      <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
        {requests.map((r) => (
          <li key={r.id}>
            <button type="button" onClick={() => setOpen(r.id)} aria-haspopup="dialog" className={`${ledgerRow} flex w-full items-center gap-3 text-left`}>
              <Portrait name={r.full_name} src={r.avatarUrl} className="size-12 text-base" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{r.full_name}</span>
                <span className="block truncate text-xs text-muted">
                  <span translate="no" className="tabular-nums text-ink-2">
                    {r.employee_code}
                  </span>
                  {' · '}
                  {ROLE_LABEL[r.target_role]}
                  {holder ? '' : ` · ${r.managerName}`}
                </span>
              </span>
              <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <Sheet open={!!request} onClose={() => setOpen(null)} title={request?.full_name ?? 'New staff'} note={request?.employee_code} focusField={false} className="lg:w-[34rem]">
        {request ? <Review key={request.id} request={request} holder={holder} onDone={done} /> : null}
      </Sheet>
    </>
  );
}

function Review({ request: r, holder, onDone }: { request: PendingStaffRequest; holder?: PermissionSet; onDone: (message: string) => void }) {
  // A Security request is approved as Security (by the owner, the only one who sees it); no other request can become one.
  const roles: readonly RequestRole[] = r.target_role === 'security_staff' ? ['security_staff'] : TEAM_ROLES.filter((x) => x !== 'marketing_staff' || canAddMarketing(r.department, holder));
  const first = roles.includes(r.target_role) ? r.target_role : roles[0];
  const [role, setRole] = useState<RequestRole>(first);
  const [flags, setFlags] = useState<PermissionSet>(() => startingFlags(first, r.department, holder));
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string>();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  const facts = [
    ['Designation', r.designation],
    ['Department', r.department],
    ['Organisation', r.organisation],
    ['Reports to', r.managerName],
    ['Work phone', r.phone ? `${r.phone}${r.show_phone_on_card ? ' (shown on the ID card)' : ''}` : null],
  ].filter((row): row is [string, string] => !!row[1]);

  function approve(event: React.FormEvent) {
    event.preventDefault();
    const checked = passwordRule.safeParse(password);
    if (!checked.success) return setPasswordError(checked.error.issues[0]?.message);
    setPasswordError(undefined);
    setError(null);
    start(async () => {
      try {
        const res = await approveStaffRequest({ id: r.id, role, password, permissions: flags });
        if (!res.ok) return setError(res.error);
        onDone(res.data.warning ?? `${r.full_name} can sign in now`);
      } catch {
        setError('That did not save. Check the connection and try again.');
      }
    });
  }

  function reject() {
    setError(null);
    start(async () => {
      try {
        const res = await rejectStaffRequest({ id: r.id, note });
        if (!res.ok) return setError(res.error);
        onDone('Request rejected');
      } catch {
        setError('That did not save. Check the connection and try again.');
      }
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col items-center gap-3">
        <Portrait name={r.full_name} src={r.avatarUrl} className="size-40" />
        <dl className="w-full divide-y divide-line text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 py-2">
              <dt className="text-muted">{label}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <form onSubmit={approve} noValidate className="flex flex-col gap-4 border-t border-line pt-4">
        <Field label="Role">
          <Select
            value={role}
            onChange={(e) => {
              const next = e.target.value as RequestRole;
              setRole(next);
              setFlags(startingFlags(next, r.department, holder));
            }}
          >
            {roles.map((x) => (
              <option key={x} value={x}>
                {ROLE_LABEL[x]}
              </option>
            ))}
          </Select>
        </Field>
        <Disclosure label="Customize permissions (defaults applied)">
          <PermissionSwitches role={role} department={r.department} stored={flags} holder={holder} onChange={setFlags} />
        </Disclosure>
        <Field label="Initial password" error={passwordError} hint="8+ characters with a letter and a number. They change it at first sign-in.">
          <PasswordInput autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Button type="submit" size="lg" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Approve &amp; Create
        </Button>
      </form>

      <div className="flex flex-col gap-3 border-t border-line pt-3">
        {rejecting ? (
          <>
            <Field label="Why? (optional)" hint="Kept with the request.">
              <Textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button variant="destructive" onClick={reject} disabled={busy}>
                Reject and remove photo
              </Button>
              <Button variant="ghost" onClick={() => setRejecting(false)} disabled={busy}>
                Cancel
              </Button>
            </div>
          </>
        ) : (
          <Button variant="ghost" className="self-start text-danger" onClick={() => setRejecting(true)} disabled={busy}>
            Reject request
          </Button>
        )}
      </div>
    </div>
  );
}
