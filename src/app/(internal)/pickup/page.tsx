import type { Metadata } from 'next';
import { refuseDigitalMarketing, requireRole } from '@/lib/auth/session';
import { INTERNAL_ROLES } from '@/lib/types';
import { PickupScanner } from './pickup-scanner';

export const metadata: Metadata = { title: 'Return pickup' };

/** Open to every active internal login, including one with every switch off (the driver account). Never Digital Marketing. */
export default async function PickupPage() {
  refuseDigitalMarketing(await requireRole(INTERNAL_ROLES));
  return (
    <div className="mx-auto flex max-w-md flex-col gap-5">
      <div>
        <h1 className="page-title">Return pickup</h1>
        <p className="mt-1.5 text-pretty text-muted">Scan the QR on the dealer’s phone to confirm you collected the item.</p>
      </div>
      <PickupScanner />
    </div>
  );
}
