import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { Plus_Jakarta_Sans } from 'next/font/google';
import { MotionProvider } from '@/components/motion/motion-provider';
import { ServiceWorkerRegister } from '@/components/service-worker-register';
import './globals.css';

/** Geometric sans-serif for both architectural display headings and body UI. Variable font across weights 400–700. */
const sans = Plus_Jakarta_Sans({ subsets: ['latin'], variable: '--font-jakarta', display: 'swap' });

/**
 * Staff app identity: manifest (src/app/manifest.webmanifest/route.ts), icons and the iOS home-screen title. /owner/login replaces all four with the
 * owner app's (src/app/owner/login/layout.tsx). Icons are declared here, not as app/icon files, so that segment can swap them.
 */
const isPublicCard = async () => (await headers()).get('x-public-card') === '1';

export async function generateMetadata(): Promise<Metadata> {
  // A public ID card (/id/*) names no app: no manifest, install title, description or app icons.
  if (await isPublicCard()) return { robots: { index: false, follow: false }, icons: { icon: [{ url: '/icon.svg', type: 'image/svg+xml' }] } };
  return STAFF_METADATA;
}

const STAFF_METADATA: Metadata = {
  title: { default: 'INDFURN Catalogue', template: '%s · INDFURN' },
  description: 'INDFURN internal showroom catalogue',
  robots: { index: false, follow: false },
  applicationName: 'INDFURN',
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'INDFURN' },
  icons: {
    icon: [
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f4f4f2' },
    { media: '(prefers-color-scheme: dark)', color: '#0d0e10' },
  ],
};

const THEME_INIT = `try{var t=localStorage.getItem('indfurn-theme')||'system';var d=t==='dark'||(t==='system'&&window.matchMedia('(prefers-color-scheme:dark)').matches);document.documentElement.classList.toggle('dark',d);}catch(e){}`;

/** Keeps Chrome's install event if it fires before React hydrates; InstallAppButton picks it up from window.__indfurnInstall. */
const INSTALL_INIT = `addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__indfurnInstall=e;});`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const publicCard = await isPublicCard();
  const nonce = (await headers()).get('x-nonce') ?? undefined; // set by the middleware's Content-Security-Policy
  return (
    <html lang="en-IN" className={sans.variable} suppressHydrationWarning>
      <head>
        <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: THEME_INIT }} />
        {publicCard ? null : <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: INSTALL_INIT }} />}
      </head>
      <body className="min-h-dvh antialiased transition-colors duration-300">
        <MotionProvider>{children}</MotionProvider>
        {publicCard ? null : <ServiceWorkerRegister />}
      </body>
    </html>
  );
}
