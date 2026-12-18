import type { Metadata } from 'next';
import { AssignedPickups } from '@/components/ops/assigned-pickups';
import { refuseReturnPickup, requireRole } from '@/lib/auth/session';
import { INTERNAL_ROLES } from '@/lib/types';
import { PickupScanner } from './pickup-scanner';

export const metadata: Metadata = { title: 'Return pickup' };

/** The owner, dispatch, receiving, the warehouse manager and drivers (`canHandleReturnPickup`). */
export default async function PickupPage() {
  const profile = await requireRole(INTERNAL_ROLES);
  refuseReturnPickup(profile);
  return (
    <div className="mx-auto flex max-w-md flex-col gap-5">
      <div>
        <h1 className="page-title">Return pickup</h1>
        <p className="mt-1.5 text-pretty text-muted">Scan the QR on the dealer’s phone to confirm you collected the item.</p>
      </div>
      {profile.role === 'ops_staff' ? <AssignedPickups /> : null}
      <PickupScanner />
    </div>
  );
}
