'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Camera, ChevronDown, Crop, Loader2, Printer, Trash2, UserPlus, UsersRound } from 'lucide-react';
import { CardScansHeader } from '@/components/staff/card-scans-sheet';
import type { CardScanSummary } from '@/lib/staff-card-scans-shared';
import { DeviceInfoLabel } from '@/components/device-info-label';
import { PageBackLink } from '@/components/page-back-link';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Disclosure } from '@/components/ui/disclosure';
import { Expand } from '@/components/motion/expand';
import { Field, Input, Select } from '@/components/ui/form';
import { DateInput } from '@/components/ui/date-input';
import { PasswordInput } from '@/components/ui/password-input';
import { PasswordStrengthMeter } from '@/components/ui/password-strength-meter';
import { suggestTemporaryPassword } from '@/lib/auth/password-strength';
import { Switch } from '@/components/ui/switch';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { CardSettings } from '@/components/staff/card-settings';
import { CardPreview, printIdCards, toCard } from '@/components/staff/id-card';
import { EntityPicker } from '@/components/staff/entity-picker';
import { PermissionSwitches } from '@/components/staff/permission-switches';
import { PortraitCropper, usePortraitCrop } from '@/components/staff/portrait-cropper';
import { QrStylePicker } from '@/components/staff/qr-style-picker';
import { ResetPasswordBox } from '@/components/staff/reset-password-box';
import { runSafeAction } from '@/lib/net-action';
import { formatMobile } from '@/lib/customer-shared';
import { entityOf } from '@/lib/entities';
import type { CardQrStyle } from '@/lib/qr/card-qr';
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
import { addTeamMember, resetMemberPassword, resetTeamMemberDevice, setMemberActive, setMemberCard, setMemberPermissions } from './actions';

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
  title: string;
  scanSummary: CardScanSummary | null;
  scopeLabel: string;
  /** The owner's choice of whose team this is. */
  children?: React.ReactNode;
};

/** Role defaults, with the department ceilings applied and cut down to what the person handing them out holds. */
function startingFlags(role: string, department: string | null, holder?: PermissionSet): PermissionSet {
  const eff = effectivePermissions(role, department, defaultPermissions(role));
  if (!holder) return eff;
  // Manage products includes media rights, so its holder may hand those out too.
  return Object.fromEntries(PERMISSIONS.map((k) => [k, eff[k] && (holder[k] || (k === 'manage_media' && holder.manage_products))])) as PermissionSet;
}

export function TeamView({ team, devices, leaderId, leaderDepartment, leaderOrganisation, holder, asOwner, title, scanSummary, scopeLabel, children }: Props) {
  const [showAdd, setShowAdd] = useState(team.length === 0);
  const [waitingOnly, setWaitingOnly] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [bulkQrStyle, setBulkQrStyle] = useState<CardQrStyle>('logo');
  const [printing, setPrinting] = useState(false);
  const [printErr, setPrintErr] = useState<string | null>(null);
  const active = team.filter((m) => m.is_active).length;
  const missingPhoto = team.filter((m) => m.is_active && !m.avatar_path);
  const visibleTeam = waitingOnly && missingPhoto.length > 0 ? missingPhoto : team;

  async function printAll() {
    setPrinting(true);
    setPrintErr(null);
    try {
      await printIdCards(team, `indfurn-team-id-cards-${bulkQrStyle}-${new Date().toISOString().slice(0, 10)}.pdf`, { qrStyle: bulkQrStyle });
      setPrintOpen(false);
    } catch (err: unknown) {
      setPrintErr(err instanceof Error ? err.message : 'Unable to create the card PDF.');
    } finally {
      setPrinting(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <CardScansHeader
        title={title}
        subtitle={`${team.length} ${team.length === 1 ? 'person' : 'people'}${team.length - active ? `, ${team.length - active} switched off` : ''}`}
        summary={scanSummary}
        scopeLabel={scopeLabel}
        primary={
          // With people on the team the form floats as a dialog; with none it is the page itself.
          team.length ? (
            <Button onClick={() => setShowAdd(true)} className="px-4">
              <UserPlus aria-hidden /> <span className="sm:hidden">Add</span>
              <span className="max-sm:hidden">Add team member</span>
            </Button>
          ) : null
        }
        menu={team.length ? [{ key: 'print', label: 'Print ID cards', icon: <Printer aria-hidden />, onSelect: () => { setPrintErr(null); setPrintOpen(true); } }] : []}
      />
      <FloatingDialog
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        size="sm"
        busy={printing}
        focusSelector={null}
        title="Print team ID cards"
        note={`${team.length} ${team.length === 1 ? 'card' : 'cards'} · Permanent CR80 PDF`}
        footer={
          <div className="flex flex-col gap-2">
            {printErr ? <Alert tone="error">{printErr}</Alert> : null}
            <DialogActions>
              <Button variant="ghost" disabled={printing} onClick={() => setPrintOpen(false)}>
                Cancel
              </Button>
              <Button disabled={printing} onClick={() => void printAll()}>
                {printing ? <Loader2 className="animate-spin" aria-hidden /> : <Printer aria-hidden />} Download PDF
              </Button>
            </DialogActions>
          </div>
        }
      >
        <QrStylePicker value={bulkQrStyle} onChange={setBulkQrStyle} disabled={printing} />
      </FloatingDialog>
      {children}

      {missingPhoto.length > 0 ? (
        <p role="status" className="flex flex-wrap items-center gap-x-3 rounded-card bg-gold-soft/65 px-4 text-sm text-ink">
          <span className="py-2.5">
            {missingPhoto.length} {missingPhoto.length === 1 ? 'person needs' : 'people need'} an ID photo
          </span>
          <button type="button" onClick={() => setWaitingOnly((w) => !w)} className="ml-auto min-h-11 font-semibold underline underline-offset-4">
            {waitingOnly ? 'Show everyone' : 'Show them'}
          </button>
        </p>
      ) : null}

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
        // Two across from 768px; an opened person grows only their own card.
        <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 md:items-start md:gap-3">
          {visibleTeam.map((m) => (
            <Member key={m.id} member={m} device={devices ? (devices[m.id] ?? null) : undefined} leaderId={leaderId} holder={holder} asOwner={asOwner} />
          ))}
        </ul>
      ) : (
        <EmptyState
          icon={<UsersRound />}
          title={asOwner ? 'No team members assigned' : 'No one reports to you yet'}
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
  const initialPasswordId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [showInitialPassword, setShowInitialPassword] = useState(false);
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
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
  const initialPassword = watch('password') ?? '';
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
    } catch {
      setError('Unable to process that photo. Please try another image.');
    } finally {
      setCompressing(false);
    }
  }

  const note = `They join ${department ?? 'your department'} and report to ${asOwner ? 'this manager' : 'you'}. Share the starting password in person.`;
  const submitLabel = photoBlob ? 'Add team member' : 'Add team member';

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
                  showFlash(`${data.full_name} is on the team.`);
                } else {
                  showFlash(`${data.full_name} is on the team, but the photo did not upload. Add it from their row.`);
                }
              } else {
                showFlash(`${data.full_name} is on the team. The photo team is asked for an ID photo.`);
              }

              clearPhoto();
              setShowInitialPassword(false);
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
          <Field
            label="Initial password"
            htmlFor={initialPasswordId}
            error={err.password?.message}
            hint={initialPassword ? undefined : '8+ characters with a letter and a number'}
          >
            <div className="flex flex-col">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <PasswordInput
                    id={initialPasswordId}
                    autoComplete="new-password"
                    revealed={showInitialPassword}
                    onRevealedChange={setShowInitialPassword}
                    aria-invalid={Boolean(err.password) || undefined}
                    {...register('password')}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={() => {
                    setValue('password', suggestTemporaryPassword(), { shouldValidate: true, shouldDirty: true });
                    setShowInitialPassword(true);
                    setError(null);
                  }}
                  className="shrink-0 px-3.5"
                >
                  Suggest
                </Button>
              </div>
              <PasswordStrengthMeter value={initialPassword} minLength={8} hideWeakHint={Boolean(err.password)} />
            </div>
          </Field>
          <p className="text-sm text-muted sm:col-span-2">They choose their own password when they first sign in.</p>
          <div className="rounded-panel border border-line bg-tint/45 p-4 sm:col-span-2">
            <div className="flex flex-wrap items-center gap-4">
              <Portrait name={fullName || 'Staff'} src={photoPreview} className="size-16 text-xl" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">ID photo (optional)</p>
                <p className="mt-0.5 text-xs text-pretty text-muted">
                  {photoPreview
                    ? 'Photo added.'
                    : 'Without one, the photo team is asked to add it.'}
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <Button type="button" variant="outline" size="sm" disabled={compressing || pending} onClick={() => fileRef.current?.click()}>
                    {compressing ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Camera className="size-3.5" aria-hidden />}
                    {photoPreview ? 'Replace photo' : 'Add photo'}
                  </Button>
                  {photoPreview && crop.canAdjust ? (
                    <Button type="button" variant="outline" size="sm" disabled={compressing || pending} onClick={crop.adjust}>
                      <Crop className="size-3.5" aria-hidden /> Adjust crop
                    </Button>
                  ) : null}
                  {photoPreview ? (
                    <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={clearPhoto} className="text-muted hover:text-danger">
                      <Trash2 className="size-3.5" aria-hidden /> Remove photo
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
              <Field label="Joining date" error={err.doj?.message}>
                <DateInput {...register('doj')} />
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
          <Disclosure label="Customise permissions">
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
        title="Add team member"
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
        <CardTitle>Add team member</CardTitle>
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
  const meta = [`registered ${shortDay(device.bound_at)}`, device.last_seen_at ? `last used ${shortDay(device.last_seen_at)}` : null].filter(Boolean).join(', ');

  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-line pb-4">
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
        note={`Signs ${name} out and allows a new device to be registered.`}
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
          <span>Also remove Face ID and fingerprint sign-ins (for a lost phone)</span>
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
  const [turningOff, setTurningOff] = useState(false);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [qrStyle, setQrStyle] = useState<CardQrStyle>('logo');
  const [printErr, setPrintErr] = useState<string | null>(null);
  const serverFlags = JSON.stringify(m.permissions);
  const [flags, setFlags] = useState<unknown>(m.permissions);
  useEffect(() => setFlags(JSON.parse(serverFlags)), [serverFlags]);
  const owner = asOwner ? leaderId : undefined; // the server ignores this for managers

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, okText: string) =>
    start(async () => {
      const res = await runSafeAction(fn);
      setMsg(res.ok ? { tone: 'ok', text: okText } : { tone: 'error', text: res.error ?? 'Failed' });
      if (res.ok) showFlash(okText);
      refreshPendingCounts();
      router.refresh(); // also after a refusal, so a switch that was turned down snaps back to what is stored
    });

  return (
    <li className={cn('min-w-0 rounded-card border border-line px-3.5 py-3 shadow-contact', m.is_active ? 'bg-surface' : 'bg-paper')}>
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={`${m.full_name}, details`} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left">
          <Portrait name={m.full_name} src={m.avatarUrl ?? null} className="size-11 text-sm" />
          <span className="min-w-0 flex-1">
            <span className={cn('block text-[15px] leading-snug font-semibold break-words', !m.is_active && 'text-muted')}>{m.full_name}</span>
            <span className="block text-[13px] break-words text-ink-2">{m.designation ?? ROLE_LABEL[m.role]}</span>
            <span className="flex flex-wrap gap-x-2.5 text-[13px] text-muted tabular-nums">
              <span translate="no" className="whitespace-nowrap">{m.employee_code}</span>
              {m.phone ? <span className="whitespace-nowrap">{formatMobile(m.phone)}</span> : null}
            </span>
            {m.is_active && !m.avatar_path ? <span className="block text-[13px] text-gold-ink">No photo yet</span> : null}
          </span>
          <ChevronDown className={cn('size-4 shrink-0 text-muted transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
        <label className="flex min-h-11 shrink-0 items-center gap-2 text-[13px] text-ink-2">
          {/* The switch already says "on"; the word is kept for the unusual state. */}
          {m.is_active ? null : 'Off'}
          <Switch
            checked={m.is_active}
            disabled={pending}
            aria-label={`${m.full_name} is active`}
            onCheckedChange={(on) => (on ? run(() => setMemberActive(m.id, true, owner), 'Activated.') : setTurningOff(true))}
          />
        </label>
      </div>
      <FloatingDialog
        open={turningOff}
        onClose={() => setTurningOff(false)}
        size="sm"
        focusSelector={null}
        title={`Switch off ${m.full_name}?`}
        footer={
          <DialogActions>
            <Button variant="ghost" onClick={() => setTurningOff(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setTurningOff(false);
                run(() => setMemberActive(m.id, false, owner), 'Switched off and signed out.');
              }}
            >
              Switch off
            </Button>
          </DialogActions>
        }
      >
        <p className="text-[15px] leading-relaxed">They are signed out and cannot sign in until you switch them on again. Nothing is deleted.</p>
      </FloatingDialog>

      <Expand open={open}>
        <div className="mt-3 flex flex-col gap-4 border-t border-line pt-4 pb-1">
          <p className="text-sm text-muted">
            {ROLE_LABEL[m.role]}
            {device === null ? '. Not signed in yet.' : ''}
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
            <p className="mb-2 text-sm font-medium">Permissions</p>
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

          <ResetPasswordBox disabled={pending} onReset={(pw) => resetMemberPassword(m.id, pw, owner)} />

          <CardSettings photo person={m} save={(change) => setMemberCard(m.id, change, owner)} />
          <CardPreview card={toCard(m)} qrStyle={qrStyle} onQrStyleChange={setQrStyle} />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="hit-44"
              onClick={() => {
                setPrintErr(null);
                void printIdCards([m], `indfurn-id-card-${m.employee_code}-${qrStyle}.pdf`, { qrStyle }).catch((err: unknown) =>
                  setPrintErr(err instanceof Error ? err.message : 'Unable to create the card PDF.'),
                );
              }}
            >
              <Printer aria-hidden /> Print this card
            </Button>
            {printErr ? <Alert tone="error">{printErr}</Alert> : null}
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
