'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ChevronDown, KeyRound, Loader2, Printer, UserPlus, UsersRound } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Disclosure } from '@/components/ui/disclosure';
import { Expand } from '@/components/motion/expand';
import { Field, Input, Select } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { Switch } from '@/components/ui/switch';
import { CardSettings } from '@/components/staff/card-settings';
import { CardPreview, printIdCards, toCard } from '@/components/staff/id-card';
import { PermissionSwitches } from '@/components/staff/permission-switches';
import { TEAM_ROLES, canAddMarketing, defaultPermissions, effectivePermissions, suggestedRole, PERMISSIONS, type PermissionSet } from '@/lib/auth/permissions';
import { BLOOD_GROUPS, teamMemberSchema, type TeamMemberInput } from '@/lib/validation/employee';
import { ROLE_LABEL, type EmployeeRow } from '@/lib/types';
import { cn, upperCaseInput } from '@/lib/utils';
import { addTeamMember, resetMemberPassword, setMemberActive, renewMemberCard, setMemberCard, setMemberPermissions } from './actions';

type Props = {
  team: EmployeeRow[];
  leaderId: string;
  leaderDepartment: string | null;
  leaderOrganisation: string | null;
  /** The manager's own effective flags (the ceiling for everything they hand out). Undefined for the owner. */
  holder?: PermissionSet;
  asOwner: boolean;
};

/** Role defaults, with the department ceilings applied and cut down to what the person handing them out holds. */
function startingFlags(role: string, department: string | null, holder?: PermissionSet): PermissionSet {
  const eff = effectivePermissions(role, department, defaultPermissions(role));
  if (!holder) return eff;
  // Manage products includes media rights, so its holder may hand those out too.
  return Object.fromEntries(PERMISSIONS.map((k) => [k, eff[k] && (holder[k] || (k === 'manage_media' && holder.manage_products))])) as PermissionSet;
}

export function TeamView({ team, leaderId, leaderDepartment, leaderOrganisation, holder, asOwner }: Props) {
  const [showAdd, setShowAdd] = useState(team.length === 0);
  const [printing, setPrinting] = useState(false);
  const active = team.filter((m) => m.is_active).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => setShowAdd((s) => !s)} variant={showAdd ? 'outline' : 'default'}>
          <UserPlus /> {showAdd ? 'Close form' : 'Add team member'}
        </Button>
        <Button
          variant="outline"
          disabled={!team.length || printing}
          onClick={async () => {
            setPrinting(true);
            try {
              await printIdCards(team);
            } finally {
              setPrinting(false);
            }
          }}
        >
          {printing ? <Loader2 className="animate-spin" /> : <Printer />} Print ID cards ({team.length})
        </Button>
        <p className="ml-auto text-sm text-muted">
          {active} active{team.length - active ? `, ${team.length - active} inactive` : ''}
        </p>
      </div>

      {showAdd ? (
        <AddMember
          leaderId={leaderId}
          department={leaderDepartment}
          organisation={leaderOrganisation}
          holder={holder}
          asOwner={asOwner}
          onDone={() => setShowAdd(false)}
        />
      ) : null}

      {team.length ? (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
          {team.map((m) => (
            <Member key={m.id} member={m} leaderId={leaderId} holder={holder} asOwner={asOwner} />
          ))}
        </ul>
      ) : (
        <EmptyState
          icon={<UsersRound />}
          title={asOwner ? 'Nobody reports to this manager yet' : 'Nobody reports to you yet'}
          actions={
            showAdd ? null : (
              <Button onClick={() => setShowAdd(true)}>
                <UserPlus aria-hidden /> Add a person
              </Button>
            )
          }
        >
          {showAdd ? 'Fill in the form above; they sign in with their staff ID and the password you set.' : 'Add the people you manage; you choose which features each one can use.'}
        </EmptyState>
      )}
    </div>
  );
}

function AddMember({
  leaderId,
  department,
  organisation,
  holder,
  asOwner,
  onDone,
}: {
  leaderId: string;
  department: string | null;
  organisation: string | null;
  holder?: PermissionSet;
  asOwner: boolean;
  onDone: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const firstRole = suggestedRole(department);
  const { register, handleSubmit, formState, reset, watch } = useForm<TeamMemberInput>({
    resolver: zodResolver(teamMemberSchema),
    defaultValues: {
      employee_code: '',
      full_name: '',
      phone: '',
      designation: '',
      organisation: organisation ?? 'Indfurn',
      doj: '',
      blood_group: '',
      emergency_phone: '',
      role: firstRole,
      password: '',
    },
  });
  const codeField = register('employee_code');
  const err = formState.errors;
  const role = watch('role') ?? firstRole;
  const [flags, setFlags] = useState<PermissionSet>(() => startingFlags(firstRole, department, holder));
  useEffect(() => setFlags(startingFlags(role, department, holder)), [role, department, holder]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add staff</CardTitle>
        <p className="text-sm text-muted">
          They join {department ?? 'your department'} and report to {asOwner ? 'this manager' : 'you'}. Share the starting password in person.
        </p>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={handleSubmit((data) =>
            start(async () => {
              setError(null);
              const res = await addTeamMember({ ...data, permissions: flags, leaderId });
              if (!res.ok) return setError(res.error);
              reset();
              onDone();
              router.refresh();
            }),
          )}
        >
          <Field label="Full name" error={err.full_name?.message}>
            <Input {...register('full_name')} />
          </Field>
          <Field label="Staff ID" error={err.employee_code?.message}>
            <Input
              {...codeField}
              onChange={(e) => {
                upperCaseInput(e); // before React Hook Form reads the value
                void codeField.onChange(e);
              }}
              placeholder="IN1026"
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              className="uppercase tracking-wide"
            />
          </Field>
          <Field label="Role" error={err.role?.message}>
            <Select {...register('role')}>
              {TEAM_ROLES.filter((r) => r !== 'marketing_staff' || canAddMarketing(department, holder)).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Phone (optional)" error={err.phone?.message}>
            <Input {...register('phone')} inputMode="tel" autoComplete="off" />
          </Field>
          <Field label="Initial password" error={err.password?.message} hint="8+ characters with a letter and a number">
            <PasswordInput autoComplete="new-password" {...register('password')} />
          </Field>
          <p className="text-sm text-muted sm:col-span-2">In production, staff will be prompted to choose their own personal password on first sign-in.</p>
          <Disclosure label="ID card details (optional)" forceOpen={Boolean(err.designation || err.doj || err.blood_group || err.emergency_phone)}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Designation" error={err.designation?.message}>
                <Input {...register('designation')} />
              </Field>
              <Field label="Date of joining" error={err.doj?.message}>
                <Input type="date" {...register('doj')} />
              </Field>
              <Field label="Blood group" error={err.blood_group?.message}>
                <Select {...register('blood_group')}>
                  <option value="">Not set</option>
                  {BLOOD_GROUPS.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Emergency number" error={err.emergency_phone?.message}>
                <Input {...register('emergency_phone')} inputMode="tel" autoComplete="off" />
              </Field>
            </div>
          </Disclosure>
          <Disclosure label="Customize permissions (defaults applied)">
            <PermissionSwitches role={role} department={department} stored={flags} holder={holder} onChange={setFlags} />
          </Disclosure>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : null} Create account
            </Button>
            {error ? <span className="text-sm text-danger">{error}</span> : null}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function Member({ member: m, leaderId, holder, asOwner }: { member: EmployeeRow; leaderId: string; holder?: PermissionSet; asOwner: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const serverFlags = JSON.stringify(m.permissions);
  const [flags, setFlags] = useState<unknown>(m.permissions);
  useEffect(() => setFlags(JSON.parse(serverFlags)), [serverFlags]);
  const owner = asOwner ? leaderId : undefined; // the server ignores this for managers

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, okText: string) =>
    start(async () => {
      const res = await fn();
      setMsg(res.ok ? { tone: 'ok', text: okText } : { tone: 'error', text: res.error ?? 'Failed' });
      router.refresh(); // also after a refusal, so a switch that was turned down snaps back to what is stored
    });

  return (
    <li className={cn('p-3', !m.is_active && 'bg-paper')}>
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <span className="min-w-0 flex-1">
            <span className={cn('block truncate font-semibold', !m.is_active && 'text-muted')}>{m.full_name}</span>
            <span className="block truncate text-sm text-muted">
              {m.employee_code} · {m.designation ?? ROLE_LABEL[m.role]}
            </span>
          </span>
          {!m.is_active ? <Badge className="shrink-0 border-danger/40 text-danger">Inactive</Badge> : null}
          <ChevronDown className={cn('size-4 shrink-0 text-muted transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
        <Switch
          checked={m.is_active}
          disabled={pending}
          aria-label={`${m.full_name} is active`}
          onCheckedChange={(on) => run(() => setMemberActive(m.id, on, owner), on ? 'Activated.' : 'Deactivated and signed out.')}
        />
      </div>

      <Expand open={open}>
        <div className="mt-3 flex flex-col gap-4 rounded-lg border border-line bg-paper p-3">
          <p className="text-sm text-muted">
            {ROLE_LABEL[m.role]}
            {m.phone ? ` · ${m.phone}` : ''}
          </p>
          <div>
            <p className="mb-2 text-sm font-medium">Features</p>
            <PermissionSwitches
              role={m.role}
              department={m.department}
              stored={flags}
              holder={holder}
              busy={pending}
              onChange={(next) => {
                setFlags(next);
                run(() => setMemberPermissions(m.id, next, owner), 'Features saved.');
              }}
            />
          </div>

          <Field label="New password" hint="8+ characters with a letter and a number. In production, staff will be prompted to choose their own personal password on first sign-in.">
            <div className="flex gap-2">
              <PasswordInput autoComplete="new-password" value={newPassword} onChange={(ev) => setNewPassword(ev.target.value)} />
              <Button
                variant="outline"
                disabled={pending || !newPassword}
                className="shrink-0"
                onClick={() =>
                  run(async () => {
                    const r = await resetMemberPassword(m.id, newPassword, owner);
                    if (r.ok) setNewPassword('');
                    return r;
                  }, 'Password changed. Share it in person.')
                }
              >
                <KeyRound /> Reset
              </Button>
            </div>
          </Field>

          <CardSettings person={m} save={(change) => setMemberCard(m.id, change, owner)} renew={() => renewMemberCard(m.id, owner)} />
          <CardPreview card={toCard(m)} />
          <div>
            <Button variant="outline" size="sm" onClick={() => printIdCards([m], `indfurn-id-card-${m.employee_code}.pdf`)}>
              <Printer /> Print this card
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {pending ? <Loader2 className="size-4 animate-spin" /> : null}
            {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}
          </div>
        </div>
      </Expand>
    </li>
  );
}
