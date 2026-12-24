'use client';

import { useRouter } from 'next/navigation';
import { useId, useState, useTransition } from 'react';
import { QrCode } from 'lucide-react';
import Link from '@/components/app-link';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Button, buttonVariants } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { TaskBar } from '@/components/ui/task-bar';
import type { DriverOption } from '@/lib/ops/tasks';
import { runSafeAction } from '@/lib/net-action';
import { assignPickup, completeTask } from '../../actions';

const card = 'flex flex-col gap-4 rounded-card border border-line bg-surface p-4 shadow-contact sm:p-5';
const heading = 'text-lg font-semibold';

type Assignment = { drivers: DriverOption[]; driverName: string | null; vehicleNo: string | null };

/** Driver and vehicle for dispatch work. The dealer reads both on their complaint. */
function useAssignment(complaintId: string, assign: Assignment | null) {
  const router = useRouter();
  const known = assign?.drivers.find((d) => d.name === assign.driverName);
  const stored = { driverId: known?.id ?? '', name: known ? '' : (assign?.driverName ?? ''), vehicle: assign?.vehicleNo ?? '' };
  const [driverId, setDriverId] = useState(stored.driverId);
  const [name, setName] = useState(stored.name);
  const [vehicle, setVehicle] = useState(stored.vehicle);
  // The page re-reads the job after a save. The form is not remounted (that would wipe "Saved."); it follows what is stored
  // only while nothing has been typed over the previous values (adjusting state while rendering, no effect).
  const [seen, setSeen] = useState(stored);
  const dirty = driverId !== seen.driverId || name !== seen.name || vehicle !== seen.vehicle;
  if (stored.driverId !== seen.driverId || stored.name !== seen.name || stored.vehicle !== seen.vehicle) {
    setSeen(stored);
    if (!dirty) {
      setDriverId(stored.driverId);
      setName(stored.name);
      setVehicle(stored.vehicle);
    }
  }
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    if (!driverId && !name.trim()) return setError('Select a driver or enter a name.');
    if (!vehicle.trim()) return setError('Enter the vehicle number.');
    start(async () => {
      const r = await runSafeAction(() => assignPickup({ complaintId, driverId: driverId || null, driverName: name, vehicleNo: vehicle }));
      if (!r.ok) return setError(r.error);
      setSaved(true);
      router.refresh();
    });
  }
  return { driverId, setDriverId, name, setName, vehicle, setVehicle, dirty, error, saved: saved && !pending, pending, save };
}

/** Finishing the task, for the duty that owns it. Asked once more: it cannot be reopened. */
function useCompletion(id: string) {
  const router = useRouter();
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [asking, setAsking] = useState(false);

  function ask(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setAsking(true);
  }

  function save() {
    setAsking(false);
    start(async () => {
      const r = await runSafeAction(() => completeTask({ id, note }));
      if (!r.ok) return setError(r.error);
      router.refresh();
    });
  }
  return { note, setNote, error, pending, asking, setAsking, ask, save };
}

/**
 * Everything the owner of a task does on it, with ONE bar at the bottom edge for its buttons (the dock steps aside). `assign` for
 * dispatch; `finish`: 'scan' for a pickup, which the QR completes, 'mark' for every other task. The filled button is the next step: the
 * assignment while there is none or it has been changed, else finishing the task.
 */
export function JobForms({ id, complaintId, assign, finish }: { id: string; complaintId: string; assign: Assignment | null; finish: 'scan' | 'mark' }) {
  const a = useAssignment(complaintId, assign);
  const c = useCompletion(id);
  const uid = useId();
  const assignForm = `${uid}-assign`;
  const finishForm = `${uid}-finish`;
  const busy = a.pending || c.pending;
  const assignFirst = Boolean(assign) && (!assign?.driverName || a.dirty);
  const groups = [
    { label: 'Drivers', people: assign?.drivers.filter((d) => d.driver) ?? [] },
    { label: 'Dispatch, receiving and warehouse', people: assign?.drivers.filter((d) => !d.driver) ?? [] },
  ].filter((g) => g.people.length);
  const error = a.error ?? c.error;
  // Two buttons share a phone's width; one alone takes all of it.
  const size = 'max-sm:flex-1 max-sm:px-3';

  const assignButton = assign ? (
    <Button key="assign" type="submit" form={assignForm} size="lg" variant={assignFirst ? 'default' : 'outline'} disabled={busy} className={size}>
      {a.pending ? 'Saving…' : assign.driverName ? 'Change assignment' : 'Assign'}
    </Button>
  ) : null;
  const finishButton =
    finish === 'scan' ? (
      <Link key="finish" href="/pickup?scan=1" className={buttonVariants({ size: 'lg', variant: assignFirst ? 'outline' : 'default', className: size })}>
        <QrCode aria-hidden /> Scan QR
      </Link>
    ) : (
      <Button key="finish" type="submit" form={finishForm} size="lg" variant={assignFirst ? 'outline' : 'default'} disabled={busy} className={size}>
        {c.pending ? 'Saving…' : 'Mark complete'}
      </Button>
    );

  return (
    <>
      {assign ? (
        <form id={assignForm} onSubmit={a.save} noValidate aria-labelledby="task-assign" className={card}>
          <h2 id="task-assign" className={heading}>
            Driver and vehicle
          </h2>
          <Field label="Driver">
            <Select value={a.driverId} onChange={(e) => a.setDriverId(e.target.value)} disabled={busy} name="driver">
              <option value="">Other driver</option>
              {groups.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.people.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </Field>
          {a.driverId ? null : (
            <Field label="Driver’s name">
              <Input value={a.name} onChange={(e) => a.setName(e.target.value)} maxLength={120} autoComplete="off" name="driver-name" disabled={busy} />
            </Field>
          )}
          <Field label="Vehicle number" hint="The dealer sees the driver’s name and this number.">
            <Input value={a.vehicle} onChange={(e) => a.setVehicle(e.target.value.toUpperCase())} maxLength={20} autoComplete="off" autoCapitalize="characters" spellCheck={false} name="vehicle-no" placeholder="KL 07 AB 1234" disabled={busy} />
          </Field>
        </form>
      ) : null}

      {finish === 'scan' ? (
        <p className="px-1 text-sm text-muted">This task completes by itself when the pickup QR is scanned.</p>
      ) : (
        <form id={finishForm} onSubmit={c.ask} aria-labelledby="task-finish" className={card}>
          <h2 id="task-finish" className={heading}>
            Complete task
          </h2>
          <Field label="Note (optional)" hint="What was done.">
            <Textarea value={c.note} onChange={(e) => c.setNote(e.target.value)} rows={3} maxLength={500} disabled={busy} className="rounded-field py-3" />
          </Field>
        </form>
      )}

      <TaskBar
        width="max-w-2xl"
        status={
          error ? (
            <p role="alert" className="text-danger">
              {error}
            </p>
          ) : a.saved && !a.dirty ? (
            <p className="text-muted">Assignment saved.</p>
          ) : null
        }
      >
        {assignFirst ? [assignButton, finishButton] : [finishButton, assignButton]}
      </TaskBar>
      <ConfirmDialog open={c.asking} onClose={() => c.setAsking(false)} onConfirm={c.save} title="Mark this task complete?" confirmLabel="Mark complete">
        <p>Do this only once the work is done. It cannot be reopened.</p>
      </ConfirmDialog>
    </>
  );
}
