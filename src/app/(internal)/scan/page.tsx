import type { Metadata } from 'next';
import { ScanView } from './scan-view';

export const metadata: Metadata = { title: 'Scan' };

export default function ScanPage() {
  return (
    <div className="mx-auto flex max-w-md flex-col gap-4">
      <h1 className="text-xl font-bold">Scan a product or box</h1>
      <ScanView />
    </div>
  );
}
