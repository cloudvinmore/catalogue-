import type { Metadata } from 'next';

/**
 * Name and icons of the INDFURN Team app, for the /ops/* layouts and the /ops/login door (they replace the Sales ones from the
 * root layout). `manifest` is null on purpose: the layouts link it by hand with crossOrigin="use-credentials", because the
 * manifest route must see the device cookie to refuse a shared showroom tablet.
 */
export const TEAM_METADATA: Metadata = {
  manifest: null,
  applicationName: 'INDFURN Team',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'INDFURN Team' },
  icons: {
    icon: [{ url: '/icons/team-192.png', sizes: '192x192', type: 'image/png' }],
    apple: [{ url: '/icons/team-apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
};
