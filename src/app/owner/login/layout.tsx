import type { Metadata } from 'next';

/**
 * The owner door links its own manifest and icons (replacing the staff ones from the root layout), so "Install" on Android /
 * desktop and "Add to Home Screen" on iOS both create the "INDFURN Owner" app that launches /owner/login. Nothing else in the
 * app links this manifest; the staff manifest never names the owner door.
 */
export const metadata: Metadata = {
  manifest: '/owner/manifest.webmanifest',
  applicationName: 'INDFURN Owner',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'INDFURN Owner' },
  icons: {
    icon: [{ url: '/icons/owner-192.png', sizes: '192x192', type: 'image/png' }],
    apple: [{ url: '/icons/owner-apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
};

export default function OwnerLoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
