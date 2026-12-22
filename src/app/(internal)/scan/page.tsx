import type { Metadata } from 'next';
import { can } from '@/lib/auth/roles';
import { requirePermission } from '@/lib/auth/session';
import { ScanView } from './scan-view';

export const metadata: Metadata = { title: 'Scan' };

export default async function ScanPage() {
  const profile = await requirePermission('view_catalogue');
  return (
    <div className="mx-auto flex max-w-md flex-col gap-5">
      <div>
        <h1 className="page-title">Scan a product</h1>
        <p className="mt-1.5 text-pretty text-muted">Position the product sticker within the frame.</p>
      </div>
      <ScanView pickup={can(profile, 'pickup')} />
    </div>
  );
}
