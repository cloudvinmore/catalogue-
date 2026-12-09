import type { Metadata } from 'next';
import { requireDealerReady } from '@/lib/dealer/context';
import { ScanView } from '@/app/(internal)/scan/scan-view';

export const metadata: Metadata = { title: 'Scan' };

export default async function DealerScanPage() {
  if (!(await requireDealerReady())) return null;
  return (
    <div className="mx-auto flex max-w-md flex-col gap-5">
      <div>
        <h1 className="page-title">Scan a product</h1>
        <p className="mt-1.5 text-pretty text-muted">Point the camera at a product or box sticker.</p>
      </div>
      <ScanView searchUrl="/api/dealer/search" base="/dealer" />
    </div>
  );
}
