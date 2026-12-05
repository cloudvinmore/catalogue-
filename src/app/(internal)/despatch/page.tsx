import type { Metadata } from 'next';
import { requirePermission } from '@/lib/auth/session';
import { listGateVehicleLogs, listWarehouseDespatches } from '@/lib/despatch';
import { DespatchView } from './despatch-view';

export const metadata: Metadata = { title: 'Despatch & Gate Pass' };

export default async function DespatchPage() {
  await requirePermission('manage_despatch');
  const [passes, logs] = await Promise.all([listWarehouseDespatches(), listGateVehicleLogs({ todayOnly: false, limit: 60 })]);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 pb-24 lg:pb-10">
      <div>
        <h1 className="page-title">Despatch &amp; Gate Pass</h1>
        <p className="mt-1.5 text-sm text-muted">
          Price-free loading sheets for verified paid orders. Tick packed items, enter vehicle details, and issue a scannable Gate Pass QR.
        </p>
      </div>
      <DespatchView initialPasses={passes} vehicleLogs={logs} />
    </div>
  );
}
