import type { Metadata } from 'next';

/** Both dealer route groups: their own installable app, never indexed. */
export const DEALER_METADATA: Metadata = {
  title: { default: 'INDFURN Dealer', template: '%s | INDFURN Dealer' },
  manifest: '/dealer/manifest.webmanifest',
  applicationName: 'INDFURN Dealer',
  appleWebApp: { capable: true, title: 'INDFURN Dealer', statusBarStyle: 'default' },
  robots: { index: false, follow: false },
};
