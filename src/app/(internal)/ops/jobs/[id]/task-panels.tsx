'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import type { DriverOption } from '@/lib/ops/tasks';
import { runSafeAction } from '@/lib/net-action';
import { assignPickup, completeTask } from '../../actions';

const card = 'flex flex-col gap-4 rounded-card border border-line bg-surface p-4 shadow-contact sm:p-5';
const heading = 'text-lg font-semibold';

function Err({ text }: { text: string | null }) {
  return text ? (
    <p role="alert" className="text-sm text-danger">
      {text}
    </p>
  ) : null;
}

/** Driver and vehicle for dispatch work. The dealer reads both on their complaint. */
export function AssignForm({ complaintId, drivers, driverName, vehicleNo }: { complaintId: string; drivers: DriverOption[]; driverName: string | null; vehicleNo: string | null }) {
  const router = useRouter();
  const known = drivers.find((d) => d.name === driverName);
  const stored = { driverId: known?.id ?? '', name: known ? '' : (driverName ?? ''), vehicle: vehicleNo ?? '' };
  const [driverId, setDriverId] = useState(stored.driverId);
  const [name, setName] = useState(stored.name);
  const [vehicle, setVehicle] = useState(stored.vehicle);
  // The page re-reads the job after a save. The form is not remounted (that would wipe "Saved."); it follows what is stored
  // only while nothing has been typed over the previous values (adjusting state while rendering, no effect).
  const [seen, setSeen] = useState(stored);
  if (stored.driverId !== seen.driverId || stored.name !== seen.name || stored.vehicle !== seen.vehicle) {
    const dirty = driverId !== seen.driverId || name !== seen.name || vehicle !== seen.vehicle;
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
  const groups = [
    { label: 'Drivers', people: drivers.filter((d) => d.driver) },
    { label: 'Dispatch, receiving and warehouse', people: drivers.filter((d) => !d.driver) },
  ].filter((g) => g.people.length);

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

  return (
    <form onSubmit={save} noValidate aria-labelledby="task-assign" className={card}>
      <h2 id="task-assign" className={heading}>
        Driver and vehicle
      </h2>
      <Field label="Driver">
        <Select value={driverId} onChange={(e) => setDriverId(e.target.value)} disabled={pending} name="driver">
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
      {driverId ? null : (
        <Field label="Driver’s name">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="off" name="driver-name" disabled={pending} />
        </Field>
      )}
      <Field label="Vehicle number" hint="The dealer sees the driver’s name and this number.">
        <Input value={vehicle} onChange={(e) => setVehicle(e.target.value.toUpperCase())} maxLength={20} autoComplete="off" autoCapitalize="characters" spellCheck={false} name="vehicle-no" placeholder="KL 07 AB 1234" disabled={pending} />
      </Field>
      <Err text={error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? 'Saving…' : driverName ? 'Change assignment' : 'Assign'}
        </Button>
        <p role="status" className="text-sm text-muted">
          {saved && !pending ? 'Saved.' : ''}
        </p>
      </div>
    </form>
  );
}

/** For the duty that owns the job. */
export function CompleteForm({ id }: { id: string }) {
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

  return (
    <form onSubmit={ask} aria-labelledby="task-finish" className={card}>
      <h2 id="task-finish" className={heading}>
        Complete task
      </h2>
      <Field label="Note (optional)" hint="What was done.">
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={500} disabled={pending} className="rounded-field py-3" />
      </Field>
      <Err text={error} />
      <div>
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? 'Saving…' : 'Mark complete'}
        </Button>
      </div>
      <ConfirmDialog open={asking} onClose={() => setAsking(false)} onConfirm={save} title="Mark this task complete?" confirmLabel="Mark complete">
        <p>Do this only once the work is done. It cannot be reopened.</p>
      </ConfirmDialog>
    </form>
  );
}
