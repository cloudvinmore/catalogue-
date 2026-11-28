import type { Metadata } from 'next';
import { ScanView } from './scan-view';

export const metadata: Metadata = { title: 'Scan' };

export default function ScanPage() {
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
