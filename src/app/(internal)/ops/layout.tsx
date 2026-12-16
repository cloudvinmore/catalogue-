import type { Metadata } from 'next';
import { OPS_MANIFEST_PATH } from '@/lib/auth/portal';
import { TEAM_METADATA } from '@/lib/ops/metadata';

export const metadata: Metadata = TEAM_METADATA;

/** The INDFURN Team app's pages link its manifest. Who may open them is checked by each page and by middleware. */
export default function OpsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <link rel="manifest" href={OPS_MANIFEST_PATH} crossOrigin="use-credentials" />
      {children}
    </>
  );
}
