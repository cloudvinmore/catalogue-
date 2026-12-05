import type { Metadata } from 'next';
import { requirePermission } from '@/lib/auth/session';
import { listGateVehicleLogs } from '@/lib/despatch';
import { GateView } from './gate-view';

export const metadata: Metadata = { title: 'Security Gate Portal' };

export default async function GatePage() {
  const profile = await requirePermission('gate_security');
  const logs = await listGateVehicleLogs({ todayOnly: true, limit: 80 });

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 pb-24 lg:pb-10">
      <div>
        <h1 className="page-title">Security Gate Portal</h1>
        <p className="mt-1 text-sm text-muted">
          Capture vehicle number plate photos for incoming and outgoing traffic, or scan a Warehouse Gate Pass QR to confirm despatch exit.
        </p>
      </div>
      <GateView userId={profile.id} initialLogs={logs} />
    </div>
  );
}
