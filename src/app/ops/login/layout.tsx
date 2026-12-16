import type { Metadata } from 'next';
import { OPS_MANIFEST_PATH } from '@/lib/auth/portal';
import { TEAM_METADATA } from '@/lib/ops/metadata';

/** The Team door links the Team manifest and icons, so "Install" here creates the "INDFURN Team" app. */
export const metadata: Metadata = TEAM_METADATA;

export default function OpsLoginLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <link rel="manifest" href={OPS_MANIFEST_PATH} crossOrigin="use-credentials" />
      {children}
    </>
  );
}
