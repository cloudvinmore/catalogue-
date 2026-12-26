import type { Metadata } from 'next';
import { PackageCheck, Phone } from 'lucide-react';
import { AssignedPickups } from '@/components/ops/assigned-pickups';
import { PushOptIn } from '@/components/push-opt-in';
import { buttonVariants } from '@/components/ui/button';
import { isOpsDriver } from '@/lib/auth/permissions';
import { refuseReturnPickup, requireRole } from '@/lib/auth/session';
import { listMyAssignedPickups } from '@/lib/ops/my-pickups';
import { officePhone } from '@/lib/ops/office-phone';
import { INTERNAL_ROLES } from '@/lib/types';
import { cn } from '@/lib/utils';
import { PickupScanner } from './pickup-scanner';

export const metadata: Metadata = { title: 'Return pickups' };

/**
 * The owner, dispatch, receiving, the warehouse manager and drivers (`canHandleReturnPickup`). A driver's day starts here, so their camera
 * stays closed until they ask for it (`?scan=1`, or the button); everyone else came to scan.
 */
export default async function PickupPage({ searchParams }: { searchParams: Promise<{ scan?: string }> }) {
  const [profile, { scan }] = await Promise.all([requireRole(INTERNAL_ROLES), searchParams]);
  refuseReturnPickup(profile);
  const driver = isOpsDriver(profile);
  const team = profile.role === 'ops_staff';
  const mine = team ? await listMyAssignedPickups() : null;
  const free = driver && mine?.length === 0;
  const phone = free ? await officePhone(profile.id) : null;

  // Someone outside the Operations team has no pickup list: the scanner is the whole page.
  const listed = team && (driver || !!mine?.length || mine === null);

  return (
    <div className={cn('mx-auto flex w-full max-w-md flex-col gap-5 pb-24 lg:pb-10', listed && 'md:max-w-3xl')}>
      <h1 className="page-title">{driver ? 'Your pickups' : 'Return pickups'}</h1>
      {/* From 768px: the jobs on the left, scanning on the right. */}
      <div className={cn('grid items-start gap-5', listed && 'md:grid-cols-2 md:gap-6')}>
        {free ? (
          <section aria-labelledby="no-pickups" className="flex flex-col items-center gap-4 rounded-panel border border-line bg-surface px-5 py-8 text-center shadow-contact">
            <PackageCheck className="size-6 text-muted" aria-hidden />
            <div>
              <h2 id="no-pickups" className="text-lg font-semibold text-ink">
                No pickups right now
              </h2>
              <p className="mt-1 text-sm text-pretty text-ink-2">A pickup appears here as soon as dispatch gives it to you.</p>
            </div>
            {phone ? (
              <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className={buttonVariants({ variant: 'outline' })}>
                <Phone aria-hidden /> Call the office
              </a>
            ) : null}
          </section>
        ) : listed ? (
          <AssignedPickups quiet={!driver} heading={!driver} />
        ) : null}
        <div className="flex min-w-0 flex-col gap-5">
          <PickupScanner startOpen={scan === '1' || !driver} />
          {/* After the pickup controls: the alerts prompt never pushes them towards the dock. */}
          {driver ? <PushOptIn userId={profile.id} note="Know at once when you are given a pickup." /> : null}
        </div>
      </div>
    </div>
  );
}
