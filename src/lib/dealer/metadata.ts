import type { Metadata } from 'next';

/** Both dealer route groups: their own installable app, never indexed. */
export const DEALER_METADATA: Metadata = {
  title: { default: 'INDFURN', template: '%s | INDFURN' },
  description: 'INDFURN furniture catalogue',
  manifest: '/dealer/manifest.webmanifest',
  applicationName: 'INDFURN',
  appleWebApp: { capable: true, title: 'INDFURN', statusBarStyle: 'default' },
  icons: {
    icon: [{ url: '/icons/partner-192.png', sizes: '192x192', type: 'image/png' }],
    apple: [{ url: '/icons/partner-apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  robots: { index: false, follow: false },
};
