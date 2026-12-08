import type { Metadata } from 'next';
import { DEALER_METADATA } from '@/lib/dealer/metadata';

export const metadata: Metadata = DEALER_METADATA;
export const dynamic = 'force-dynamic';

export default function DealerPublicLayout({ children }: { children: React.ReactNode }) {
  return children;
}
