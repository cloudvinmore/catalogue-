import { DoorHelp } from '@/components/sign-in-door';
import { IosInstallNote } from '@/components/install-app-button';

/** The same help on the staff and the Operations door. It names no other door. */
export function StaffDoorHelp() {
  return (
    <DoorHelp>
      <li>Forgot your password? Ask your manager to reset it.</li>
      <li>Card not reading? Type the Staff ID printed on it.</li>
      <IosInstallNote />
    </DoorHelp>
  );
}
