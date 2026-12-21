'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Camera, ChevronDown, Clock3, Crop, KeyRound, Loader2, Printer, Trash2, UserPlus, UsersRound } from 'lucide-react';
import { DeviceInfoLabel } from '@/components/device-info-label';
import { PageBackLink } from '@/components/page-back-link';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Button, buttonVariants } from '@/components/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Disclosure } from '@/components/ui/disclosure';
import { Expand } from '@/components/motion/expand';
import { Field, Input, Select } from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import { Switch } from '@/components/ui/switch';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { CardSettings } from '@/components/staff/card-settings';
import { CardPreview, printIdCards, toCard } from '@/components/staff/id-card';
import { EntityPicker } from '@/components/staff/entity-picker';
import { PermissionSwitches } from '@/components/staff/permission-switches';
import { PortraitCropper, usePortraitCrop } from '@/components/staff/portrait-cropper';
import { runSafeAction } from '@/lib/net-action';
import { entityOf } from '@/lib/entities';
import { Portrait } from '@/app/(internal)/admin/staff-media/portrait';
import { compressToWebp } from '@/lib/images/compress';
import { PORTRAIT_H } from '@/lib/images/portrait-crop';
import { uploadStaffPhoto } from '@/lib/images/staff-photo';
import { DEFAULT_TEAM_ROLE, TEAM_ROLES, canAddMarketing, defaultPermissions, effectivePermissions, PERMISSIONS, type PermissionSet } from '@/lib/auth/permissions';
import { BLOOD_GROUPS, teamMemberSchema, type TeamMemberInput } from '@/lib/validation/employee';
import { ROLE_LABEL, type EmployeeRow } from '@/lib/types';
import type { TeamDeviceRecord } from '@/lib/device/team';
import { shortDay } from '@/lib/device/ua';
import { cn, upperCaseInput } from '@/lib/utils';
import { addTeamMember, resetMemberPassword, resetTeamMemberDevice, setMemberActive, renewMemberCard, setMemberCard, setMemberPermissions } from './actions';

type Props = {
  team: EmployeeRow[];
  /** Each member's registered device (null = none yet). Null when devices cannot be read: the device parts are left out. */
  devices: Record<string, TeamDeviceRecord | null> | null;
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

export function TeamView({ team, devices, leaderId,leaderDepartment, leaderOrganisation, holder, asOwner }: Props) {
  const [showAdd, setShowAdd] = useState(team.length === 0);
  const [waitingOnly, setWaitingOnly] = useState(false);
  const [printing, setPrinting] = useState(false);
  const active = team.filter((m) => m.is_active).length;
  const missingPhoto = team.filter((m) => m.is_active && !m.avatar_path);
  const visibleTeam = waitingOnly && missingPhoto.length > 0 ? missingPhoto : team;

  return (
    <div className="flex flex-col gap-4">
      {missingPhoto.length > 0 ? (
        <section
          role="status"
          aria-label="Photo request pending"
          className="flex flex-col gap-3 rounded-card border border-primary/35 bg-gold-soft/65 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <Clock3 className="mt-0.5 size-[18px] shrink-0 text-primary" aria-hidden />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink tabular-nums">
                Request Pending · {missingPhoto.length} {missingPhoto.length === 1 ? 'team member' : 'team members'} waiting for ID photo from Graphics
              </p>
              <p className="mt-0.5 text-xs text-ink-2">
                Staff accounts are active and assigned to your team. You can also expand any row to add a photo yourself.
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button type="button" variant={waitingOnly ? 'default' : 'outline'} size="sm" onClick={() => setWaitingOnly((w) => !w)}>
              {waitingOnly ? `Show all (${team.length})` : `Filter waiting (${missingPhoto.length})`}
            </Button>
            <Link href="/pending?tab=waiting" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
              Pending queue
            </Link>
          </div>
        </section>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {/* With people on the team the form floats as a dialog, so the button only opens it; with none it is the page itself. */}
        <Button onClick={() => (team.length ? setShowAdd(true) : setShowAdd((s) => !s))} variant={showAdd && !team.length ? 'outline' : 'default'}>
          <UserPlus /> {showAdd && !team.length ? 'Close form' : 'Add team member'}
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
          // With nobody on the team yet the form is the page itself (no list to go back to); otherwise it floats as a dialog.
          dialog={team.length > 0}
          onBack={team.length ? () => setShowAdd(false) : undefined}
          onDone={() => setShowAdd(false)}
        />
      ) : null}

      {visibleTeam.length ? (
        <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
          {visibleTeam.map((m) => (
            <Member key={m.id} member={m} device={devices ? (devices[m.id] ?? null) : undefined} leaderId={leaderId} holder={holder} asOwner={asOwner} />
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
  dialog,
  onBack,
  onDone,
}: {
  leaderId: string;
  department: string | null;
  organisation: string | null;
  holder?: PermissionSet;
  asOwner: boolean;
  /** true: a floating dialog (a team already exists); false: the first-run form on the page. */
  dialog: boolean;
  onBack?: () => void;
  onDone: () => void;
}) {
  const router = useRouter();
  const formId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoKb, setPhotoKb] = useState<number | null>(null);
  const [compressing, setCompressing] = useState(false);
  const firstRole = DEFAULT_TEAM_ROLE;
  const { register, handleSubmit, formState, reset, watch, setValue } = useForm<TeamMemberInput>({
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
  const fullName = watch('full_name') ?? '';
  const chosenOrganisation = watch('organisation');
  const [flags, setFlags] = useState<PermissionSet>(() => startingFlags(firstRole, department, holder));
  useEffect(() => setFlags(startingFlags(role, department, holder)), [role, department, holder]);
  useEffect(() => {
    return () => {
      if (photoPreview) URL.revokeObjectURL(photoPreview);
    };
  }, [photoPreview]);

  const crop = usePortraitCrop((cropped) => void pickPhoto(cropped));

  function clearPhoto() {
    if (photoPreview) URL.revokeObjectURL(photoPreview);
    setPhotoBlob(null);
    setPhotoPreview(null);
    setPhotoKb(null);
    crop.forget();
    if (fileRef.current) fileRef.current.value = '';
  }

  // The picked file is framed first; this runs on the 600 x 750 result of "Use this photo".
  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    setCompressing(true);
    setError(null);
    try {
      const compressed = await compressToWebp(file, { maxDimension: PORTRAIT_H, targetMB: 0.14 });
      if (photoPreview) URL.revokeObjectURL(photoPreview);
      setPhotoBlob(compressed);
      setPhotoPreview(URL.createObjectURL(compressed));
      setPhotoKb(Math.max(1, Math.round(compressed.size / 1024)));
    } catch {
      setError('Could not process that photo. Try another image.');
    } finally {
      setCompressing(false);
    }
  }

  const note = `They join ${department ?? 'your department'} and report to ${asOwner ? 'this manager' : 'you'}. Share the starting password in person.`;
  const submitLabel = photoBlob ? 'Create & Assign Staff' : 'Assign Staff & Send Photo Request';

  const form = (
        <form
          id={formId}
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={handleSubmit((data) =>
            start(async () => {
              setError(null);
              const res = await runSafeAction(() => addTeamMember({ ...data, permissions: flags, leaderId }));
              if (!res.ok) return setError(res.error);

              if (photoBlob) {
                const path = await uploadStaffPhoto(res.data.id, photoBlob).catch(() => null);
                const cardRes = path ? await setMemberCard(res.data.id, { avatar_path: path }, leaderId).catch(() => null) : null;
                if (path && cardRes?.ok) {
                  showFlash(`${data.full_name} created & assigned to team.`);
                } else {
                  showFlash(`${data.full_name} assigned, but photo upload failed — request sent to Graphics.`);
                }
              } else {
                showFlash(`${data.full_name} assigned. ID photo request sent to Graphics.`);
              }

              clearPhoto();
              reset();
              refreshPendingCounts();
              onDone();
              router.refresh();
            }),
          )}
        >
          <Field label="Full name" error={err.full_name?.message}>
            <Input {...register('full_name')} />
          </Field>
          <EntityPicker value={chosenOrganisation} onChange={(v) => setValue('organisation', v)} error={err.organisation?.message} />
          <Field label="Staff ID" error={err.employee_code?.message}>
            <Input
              {...codeField}
              onChange={(e) => {
                upperCaseInput(e); // before React Hook Form reads the value
                void codeField.onChange(e);
              }}
              placeholder={`${entityOf({ organisation: chosenOrganisation }).idPrefix}0000`}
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
          <p className="text-sm text-muted sm:col-span-2">They choose their own password when they first sign in.</p>
          <div className="rounded-panel border border-line bg-tint/45 p-4 sm:col-span-2">
            <div className="flex flex-wrap items-center gap-4">
              <Portrait name={fullName || 'Staff'} src={photoPreview} className="size-16 text-xl" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">ID Photo (Optional)</p>
                <p className="mt-0.5 text-xs text-pretty text-muted">
                  {photoPreview
                    ? `Ready (${photoKb ?? '—'} KB WebP). Photo will be saved with the staff profile.`
                    : 'No photo uploaded — staff will be assigned to your team immediately, and an ID photo request will be sent to Graphics as Pending.'}
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <Button type="button" variant="outline" size="sm" disabled={compressing || pending} onClick={() => fileRef.current?.click()}>
                    {compressing ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Camera className="size-3.5" aria-hidden />}
                    {photoPreview ? 'Replace Photo' : 'Upload Photo (Optional)'}
                  </Button>
                  {photoPreview && crop.canAdjust ? (
                    <Button type="button" variant="outline" size="sm" disabled={compressing || pending} onClick={crop.adjust}>
                      <Crop className="size-3.5" aria-hidden /> Adjust crop
                    </Button>
                  ) : null}
                  {photoPreview ? (
                    <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={clearPhoto} className="text-muted hover:text-danger">
                      <Trash2 className="size-3.5" aria-hidden /> Send Photo Request to Graphics instead
                    </Button>
                  ) : null}
                </div>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="sr-only"
                tabIndex={-1}
                aria-hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) crop.pick(file);
                }}
              />
            </div>
          </div>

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
          {dialog ? null : (
            <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
              <Button type="submit" disabled={pending || compressing}>
                {pending ? <Loader2 className="animate-spin" /> : null} {submitLabel}
              </Button>
              {error ? <span className="text-sm text-danger">{error}</span> : null}
            </div>
          )}
        </form>
  );

  if (dialog) {
    return (
      <FloatingDialog
        open
        onClose={onDone}
        title="Add staff"
        note={note}
        size="lg"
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
              <Button variant="ghost" onClick={onDone} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" form={formId} disabled={pending || compressing}>
                {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} {submitLabel}
              </Button>
            </DialogActions>
          </div>
        }
      >
        {form}
        {/* Outside the <form>, as its own dialog opened over this one. */}
        <PortraitCropper {...crop.cropperProps} />
      </FloatingDialog>
    );
  }

  return (
    <Card>
      <CardHeader>
        {onBack ? <PageBackLink label="Team" onClick={onBack} /> : null}
        <CardTitle>Add staff</CardTitle>
        <p className="text-sm text-muted">{note}</p>
      </CardHeader>
      <CardContent>
        {form}
        <PortraitCropper {...crop.cropperProps} />
      </CardContent>
    </Card>
  );
}

/** The registered device and its reset, behind a confirmation. */
function MemberDevice({ name, device, pending, onReset }: { name: string; device: TeamDeviceRecord; pending: boolean; onReset: (removePasskeys: boolean) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [passkeys, setPasskeys] = useState(false);
  const close = () => {
    setConfirming(false);
    setPasskeys(false);
  };
  const meta = [`bound ${shortDay(device.bound_at)}`, device.last_seen_at ? `seen ${shortDay(device.last_seen_at)}` : null].filter(Boolean).join(' · ');

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-card bg-tint/60 p-3.5">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">Registered device</p>
        <DeviceInfoLabel uaSummary={device.ua_summary} meta={meta} className="mt-1" />
      </div>
      <Button variant="outline" size="sm" className="hit-44" disabled={pending} onClick={() => setConfirming(true)}>
        Reset device lock
      </Button>

      <FloatingDialog
        open={confirming}
        onClose={close}
        focusSelector={null}
        size="sm"
        title="Reset device lock"
        note={`Unbinds the current device so ${name} can sign in on a new or reinstalled device.`}
        footer={
          <DialogActions>
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={() => {
                const remove = passkeys;
                close();
                onReset(remove);
              }}
            >
              Reset device lock
            </Button>
          </DialogActions>
        }
      >
        <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
          <input type="checkbox" checked={passkeys} onChange={(ev) => setPasskeys(ev.target.checked)} className="mt-0.5 size-[18px] accent-primary" />
          <span>Also remove Face ID / Fingerprint passkeys (for a lost phone)</span>
        </label>
      </FloatingDialog>
    </div>
  );
}

function Member({
  member: m,
  device,
  leaderId,
  holder,
  asOwner,
}: {
  member: EmployeeRow;
  /** Undefined = devices unavailable; null = no device bound yet. */
  device: TeamDeviceRecord | null | undefined;
  leaderId: string;
  holder?: PermissionSet;
  asOwner: boolean;
}) {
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
      const res = await runSafeAction(fn);
      setMsg(res.ok ? { tone: 'ok', text: okText } : { tone: 'error', text: res.error ?? 'Failed' });
      refreshPendingCounts();
      router.refresh(); // also after a refusal, so a switch that was turned down snaps back to what is stored
    });

  return (
    <li className={cn('p-3', !m.is_active && 'bg-paper')}>
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <Portrait name={m.full_name} src={m.avatarUrl ?? null} className="size-10 text-sm" />
          <span className="min-w-0 flex-1">
            <span className={cn('block truncate font-semibold', !m.is_active && 'text-muted')}>{m.full_name}</span>
            <span className="block truncate text-sm text-muted">
              {m.employee_code} · {m.designation ?? ROLE_LABEL[m.role]}
            </span>
            {device !== undefined ? (
              <span className="mt-1 block">
                {device ? (
                  <DeviceInfoLabel uaSummary={device.ua_summary} meta={[`bound ${shortDay(device.bound_at)}`, device.last_seen_at ? `seen ${shortDay(device.last_seen_at)}` : null].filter(Boolean).join(' · ')} compact />
                ) : (
                  <span className="text-xs text-muted">No device bound yet</span>
                )}
              </span>
            ) : null}
          </span>
          {m.is_active && !m.avatar_path ? (
            <Badge className="shrink-0 border-accent/35 bg-accent/[0.08] text-accent-strong">Photo Pending · Sent to Graphics</Badge>
          ) : null}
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
        <div className="mt-3 flex flex-col gap-4 border-t border-line pt-4 pb-1">
          <p className="text-sm text-muted">
            {ROLE_LABEL[m.role]}
            {m.phone ? ` · ${m.phone}` : ''}
          </p>
          {device ? (
            <MemberDevice
              name={m.full_name}
              device={device}
              pending={pending}
              onReset={(removePasskeys) =>
                run(() => resetTeamMemberDevice(m.id, removePasskeys, owner), removePasskeys ? 'Device lock reset and Face ID / fingerprint removed.' : 'Device lock reset.')
              }
            />
          ) : null}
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

          <Field label="New password" hint="8+ characters with a letter and a number. They choose their own password when they next sign in.">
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

          <CardSettings photo person={m} save={(change) => setMemberCard(m.id, change, owner)} renew={() => renewMemberCard(m.id, owner)} />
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
