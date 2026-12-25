'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronRight, Loader2 } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { ledgerRow } from '@/components/ledger';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { PermissionSwitches } from '@/components/staff/permission-switches';
import { Button } from '@/components/ui/button';
import { Disclosure } from '@/components/ui/disclosure';
import { Field, Select, Textarea } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { PasswordStrengthMeter } from '@/components/ui/password-strength-meter';
import { parseResetPassword } from '@/lib/auth/password-reset';
import { suggestTemporaryPassword } from '@/lib/auth/password-strength';
import { PERMISSIONS, TEAM_ROLES, canAddMarketing, defaultPermissions, effectivePermissions, type PermissionSet, type RequestRole } from '@/lib/auth/permissions';
import { ROLE_LABEL } from '@/lib/types';
import { Portrait } from '../admin/staff-media/portrait';
import { approveStaffRequest, rejectStaffRequest } from './actions';

export type PendingStaffRequest = {
  id: string;
  employee_code: string;
  full_name: string;
  designation: string | null;
  organisation: string | null;
  /** The reporting manager's department: the new person joins it. */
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
  // The request stays mounted while the dialog fades out; `n` gives each opening a fresh form.
  const [open, setOpen] = useState<{ id: string; open: boolean; n: number } | null>(null);
  const request = requests.find((r) => r.id === open?.id) ?? null;
  const close = () => setOpen((prev) => (prev ? { ...prev, open: false } : prev));

  function done(message: string) {
    close();
    showFlash(message);
    refreshPendingCounts();
    router.refresh();
  }

  return (
    <>
      <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
        {requests.map((r) => (
          <li key={r.id}>
            <button type="button" onClick={() => setOpen((prev) => ({ id: r.id, open: true, n: (prev?.n ?? 0) + 1 }))} aria-haspopup="dialog" className={`${ledgerRow} flex w-full items-center gap-3 text-left`}>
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
      {request && open ? <Review key={open.n} open={open.open} request={request} holder={holder} onClose={close} onDone={done} /> : null}
    </>
  );
}

function Review({ open, request: r, holder, onClose, onDone }: { open: boolean; request: PendingStaffRequest; holder?: PermissionSet; onClose: () => void; onDone: (message: string) => void }) {
  const roles: readonly RequestRole[] = TEAM_ROLES.filter((x) => x !== 'marketing_staff' || canAddMarketing(r.department, holder));
  const first = roles.includes(r.target_role) ? r.target_role : roles[0];
  const [role, setRole] = useState<RequestRole>(first);
  const [flags, setFlags] = useState<PermissionSet>(() => startingFlags(first, r.department, holder));
  const [password, setPassword] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [passwordError, setPasswordError] = useState<string>();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const formId = useId();
  const passwordId = useId();

  const facts = [
    ['Designation', r.designation],
    ['Department', r.department],
    ['Organisation', r.organisation],
    ['Reports to', r.managerName],
    ['Work phone', r.phone ? `${r.phone}${r.show_phone_on_card ? ' (shown on the ID card)' : ''}` : null],
  ].filter((row): row is [string, string] => !!row[1]);

  function approve(event: React.FormEvent) {
    event.preventDefault();
    const checked = parseResetPassword(password);
    if (!checked.ok) return setPasswordError(checked.error);
    setPasswordError(undefined);
    setError(null);
    start(async () => {
      try {
        const res = await approveStaffRequest({ id: r.id, role, password: checked.password, permissions: flags });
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
    <FloatingDialog
      open={open}
      onClose={onClose}
      title={r.full_name}
      note={r.employee_code}
      size="lg"
      busy={busy}
      focusSelector={null}
      footer={
        <div className="flex flex-col gap-2">
          {error && !rejecting ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <DialogActions>
            <Button variant="ghost" className="text-danger" onClick={() => setRejecting(true)} disabled={busy}>
              Reject request
            </Button>
            <Button type="submit" form={formId} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Approve &amp; create
            </Button>
          </DialogActions>
        </div>
      }
    >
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

        <form id={formId} onSubmit={approve} noValidate className="flex flex-col gap-4 border-t border-line pt-4">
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
          <Disclosure label="Customise permissions">
            <PermissionSwitches role={role} department={r.department} stored={flags} holder={holder} onChange={setFlags} />
          </Disclosure>
          <Field
            label="Initial password"
            htmlFor={passwordId}
            error={passwordError}
            hint={password ? 'They change it at first sign-in.' : '8+ characters with a letter and a number. They change it at first sign-in.'}
          >
            <div className="flex flex-col">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <PasswordInput
                    id={passwordId}
                    autoComplete="new-password"
                    value={password}
                    revealed={revealed}
                    onRevealedChange={setRevealed}
                    aria-invalid={Boolean(passwordError) || undefined}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (passwordError) setPasswordError(undefined);
                      if (error) setError(null);
                    }}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setPassword(suggestTemporaryPassword());
                    setRevealed(true);
                    setPasswordError(undefined);
                    setError(null);
                  }}
                  className="shrink-0 px-3.5"
                >
                  Suggest
                </Button>
              </div>
              <PasswordStrengthMeter value={password} minLength={8} hideWeakHint={Boolean(passwordError)} />
            </div>
          </Field>
        </form>
      </div>

      <FloatingDialog
        open={rejecting}
        onClose={() => setRejecting(false)}
        title="Reject this request?"
        note="The photo is removed. The note is kept with the request."
        size="sm"
        busy={busy}
        focusSelector="textarea"
        footer={
          <div className="flex flex-col gap-2">
            {error ? (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            ) : null}
            <DialogActions>
              <Button variant="ghost" onClick={() => setRejecting(false)} disabled={busy}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={reject} disabled={busy}>
                {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Reject and remove photo
              </Button>
            </DialogActions>
          </div>
        }
      >
        <Field label="Why? (optional)" hint="Kept with the request.">
          <Textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </FloatingDialog>
    </FloatingDialog>
  );
}
