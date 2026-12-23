'use client';

import { Fingerprint } from 'lucide-react';
import { PasskeyManager, type PasskeyItem } from '@/components/passkey-manager';
import { DialogFooterActions, SettingsDialogRow } from '@/components/ui/settings-dialog';

/** "Face ID & fingerprint": the row says how many devices are set up, the dialog turns this one on or removes others. */
export function PasskeyRow({ userId, items, remove }: { userId: string; items: PasskeyItem[]; remove: (id: string) => Promise<{ ok: boolean; error?: string }> }) {
  const count = items.length;
  return (
    <SettingsDialogRow icon={<Fingerprint />} label="Face ID & fingerprint" value={count === 0 ? <span className="font-medium text-gold-ink">Set up on this device</span> : count === 1 ? '1 device' : `${count} devices`} size="md">
      <PasskeyManager embedded userId={userId} items={items} remove={remove} />
      <DialogFooterActions noSubmit cancelLabel="Close" />
    </SettingsDialogRow>
  );
}
