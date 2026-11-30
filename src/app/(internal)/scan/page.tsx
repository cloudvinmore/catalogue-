import type { Metadata } from 'next';
import { requirePermission } from '@/lib/auth/session';
import { ScanView } from './scan-view';

export const metadata: Metadata = { title: 'Scan' };

export default async function ScanPage() {
  await requirePermission('view_catalogue');
  return (
    <div className="mx-auto flex max-w-md flex-col gap-5">
      <div>
        <h1 className="text-[26px] leading-tight font-semibold">Scan a product</h1>
        <p className="text-muted">Point the camera at a product or box sticker.</p>
      </div>
      <ScanView />
    </div>
  );
}
