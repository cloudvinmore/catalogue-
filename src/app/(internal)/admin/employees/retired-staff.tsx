'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Search, UserCheck } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Field, Input } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { PasswordStrengthMeter } from '@/components/ui/password-strength-meter';
import { suggestTemporaryPassword } from '@/lib/auth/password-strength';
import { OPS_DUTIES, PERMISSION_LABEL, type OpsDuty } from '@/lib/auth/permissions';
import { ROLE_LABEL, type UserRole } from '@/lib/types';
import { cn } from '@/lib/utils';
import { activateAsTeam } from './actions';
import { OFFLINE_ERROR } from '@/lib/net-action';

/** A switched-off roster account from before the lean core (028): a retired role, or the manager of a retired department. */
export type RetiredPerson = {
  id: string;
  employee_code: string | null;
  full_name: string;
  designation: string | null;
  department: string | null;
  role: UserRole;
};

export function RetiredStaff({ people }: { people: RetiredPerson[] }) {
  const [q, setQ] = useState('');
  // The person stays mounted while the dialog fades out; `n` gives each opening a fresh form.
  const [choosing, setChoosing] = useState<{ person: RetiredPerson; open: boolean; n: number } | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const needle = q.trim().toLowerCase();
  const shown = people.filter(
    (p) => !needle || `${p.full_name} ${p.employee_code ?? ''} ${p.designation ?? ''} ${p.department ?? ''}`.toLowerCase().includes(needle),
  );

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-pretty text-muted">
        Inactive accounts from former departments. Activating restores the same Staff ID and ID card.
      </p>
      {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}
      {people.length ? (
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            type="search"
            name="retired-search"
            autoComplete="off"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name, staff ID or department…"
            aria-label="Search retired staff"
            className="pl-10"
          />
        </div>
      ) : null}
      {shown.length ? (
        <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
          {shown.map((p) => (
            <li key={p.id} className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p translate="no" className="font-semibold break-words">
                  {p.full_name}
                </p>
                <p className="text-sm break-words text-muted">{[p.employee_code, p.designation].filter(Boolean).join(' · ')}</p>
                <span className="mt-1.5 flex flex-wrap gap-1.5">
                  <Badge>{ROLE_LABEL[p.role]}</Badge>
                  {p.department ? <Badge>{p.department}</Badge> : null}
                </span>
              </div>
              <Button
                className="w-full sm:w-auto"
                onClick={() => {
                  setNotice(null);
                  setChoosing((prev) => ({ person: p, open: true, n: (prev?.n ?? 0) + 1 }));
                }}
              >
                <UserCheck aria-hidden /> Activate for Operations
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-panel border border-dashed border-line-strong bg-surface p-8 text-center text-sm text-muted">
          {people.length ? 'No results match. Clear the search.' : 'No retired accounts.'}
        </p>
      )}

      {choosing ? (
        <ActivateDialog
          key={choosing.n}
          open={choosing.open}
          person={choosing.person}
          onClose={() => setChoosing({ ...choosing, open: false })}
          onDone={(warning) => {
            setNotice(
              warning
                ? { tone: 'error', text: `${choosing.person.full_name}: ${warning}` }
                : { tone: 'ok', text: `${choosing.person.full_name} is active as Team.` },
            );
            setChoosing({ ...choosing, open: false });
          }}
        />
      ) : null}
    </div>
  );
}

const chip = (on: boolean) =>
  cn(
    'press-sm min-h-11 rounded-full border px-4 text-sm font-medium disabled:opacity-50',
    on ? 'border-primary/45 bg-primary/[0.1] font-semibold text-ink' : 'border-line bg-surface text-ink-2 hover:border-line-strong',
  );

function ActivateDialog({
  open,
  person,
  onClose,
  onDone,
}: {
  open: boolean;
  person: RetiredPerson;
  onClose: () => void;
  onDone: (warning: string | null) => void;
}) {
  const router = useRouter();
  // Nothing is chosen to begin with: "Delivery / Driver" is a choice of its own, not what an empty form means.
  const [driver, setDriver] = useState(false);
  const [duties, setDuties] = useState<OpsDuty[]>([]);
  const [password, setPassword] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const formId = useId();
  const passwordId = useId();

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title="Activate for Operations"
      note={[person.full_name, person.employee_code].filter(Boolean).join(', ')}
      size="md"
      busy={pending}
      focusSelector={null}
      footer={
        <div className="flex flex-col gap-2">
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <DialogActions>
            <Button variant="ghost" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" form={formId} disabled={pending}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Activate
            </Button>
          </DialogActions>
        </div>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          if (!driver && !duties.length) return setError('Choose what this person does.');
          start(async () => {
            const res = await activateAsTeam({ id: person.id, duties: driver ? [] : duties, password }).catch(() => ({
              ok: false as const,
              error: OFFLINE_ERROR,
            }));
            if (!res.ok) return setError(res.error);
            onDone(res.data.warning);
            router.refresh();
          });
        }}
      >
        <fieldset disabled={pending}>
          <legend className="mb-2 text-[13px] font-semibold text-ink-2">Assigned duties</legend>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-pressed={driver}
              className={chip(driver)}
              onClick={() => {
                setDriver(!driver);
                setDuties([]);
                setError(null);
              }}
            >
              Delivery / Driver
            </button>
            {OPS_DUTIES.map((d) => {
              const on = duties.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  className={chip(on)}
                  onClick={() => {
                    setDriver(false);
                    setDuties((all) => (on ? all.filter((k) => k !== d) : [...all, d]));
                    setError(null);
                  }}
                >
                  {PERMISSION_LABEL[d].label}
                </button>
              );
            })}
          </div>
        </fieldset>
        {driver || duties.length ? (
          <ul className="flex flex-col gap-1.5 text-xs text-muted">
            {driver ? (
              <li>
                No desk duties. Warehouse &amp; Logistics drivers have access to the pickup scanner.
              </li>
            ) : null}
            {duties.map((d) => (
              <li key={d}>
                <span className="font-semibold text-ink-2">{PERMISSION_LABEL[d].label}:</span> {PERMISSION_LABEL[d].note}
              </li>
            ))}
          </ul>
        ) : null}
        <Field
          label="Temporary password (optional)"
          htmlFor={passwordId}
          hint={
            password
              ? 'They choose their own password at first sign-in.'
              : 'Leave empty if they still know their password. Otherwise 8+ characters with a letter and a number.'
          }
        >
          <div className="flex flex-col">
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <PasswordInput
                  id={passwordId}
                  name="temporary-password"
                  autoComplete="new-password"
                  value={password}
                  revealed={revealed}
                  onRevealedChange={setRevealed}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError(null);
                  }}
                  disabled={pending}
                />
              </div>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setPassword(suggestTemporaryPassword());
                  setRevealed(true);
                  setError(null);
                }}
                className="shrink-0 px-3.5"
              >
                Suggest
              </Button>
            </div>
            <PasswordStrengthMeter value={password} minLength={8} />
          </div>
        </Field>
      </form>
    </FloatingDialog>
  );
}
