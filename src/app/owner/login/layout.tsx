import type { Metadata } from 'next';
import { OWNER_MANIFEST_PATH } from '@/lib/auth/portal';

/**
 * The owner door links its own manifest and icons (replacing the staff ones from the root layout), so "Install" on Android /
 * desktop and "Add to Home Screen" on iOS both create the "INDFURN Owner" app that launches /owner/login. Nothing else in the
 * app links this manifest; the staff manifest never names the owner door.
 */
export const metadata: Metadata = {
  // Linked by hand below: Next's own tag sends no cookies, and the manifest route must see the device cookie to refuse a
  // shared showroom tablet.
  manifest: null,
  applicationName: 'INDFURN Owner',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'INDFURN Owner' },
  icons: {
    icon: [{ url: '/icons/owner-192.png', sizes: '192x192', type: 'image/png' }],
    apple: [{ url: '/icons/owner-apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
};

export default function OwnerLoginLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <link rel="manifest" href={OWNER_MANIFEST_PATH} crossOrigin="use-credentials" />
      {children}
    </>
  );
}
