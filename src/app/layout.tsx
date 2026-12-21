import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { Bodoni_Moda, Cinzel, Cormorant_Garamond, Fraunces, Jost, Plus_Jakarta_Sans } from 'next/font/google';
import { MotionProvider } from '@/components/motion/motion-provider';
import { ServiceWorkerRegister } from '@/components/service-worker-register';
import './globals.css';

/** Geometric sans-serif for UI: labels, forms, tables and every price (tabular figures). Variable font across weights 400–700. */
const sans = Plus_Jakarta_Sans({ subsets: ['latin'], variable: '--font-jakarta', display: 'swap' });
/** Display serif for page titles, hero headlines and brand names (`--font-display`). Self-hosted by next/font. */
const serif = Cormorant_Garamond({ subsets: ['latin'], weight: ['500', '600', '700'], variable: '--font-cormorant', display: 'swap' });
/** The INDFURN wordmark and nothing else (`.font-wordmark` in globals.css). Roman inscriptional capitals, self-hosted. */
const wordmark = Cinzel({ subsets: ['latin'], weight: ['600', '700'], variable: '--font-wordmark', display: 'swap' });
/**
 * Brand display faces (2026-12-21), two weights each (500 titles, 700 bold headings), Latin only, bound to semantic variables in globals.css:
 * VESLA (Vividly Modern) = Jost, a geometric architectural sans, set as `--font-display` inside `[data-brand-theme='vesla']`;
 * Wonderwud (natural character) = Fraunces, a soft warm serif, set the same way inside `[data-brand-theme='wonderwud']`;
 * General = Bodoni Moda, a sculptural high-contrast serif, used through `.face-general` (General has no theme of its own).
 * All brands, Home greetings and every other screen keep Cormorant Garamond (`--font-display`).
 */
const faceVesla = Jost({ subsets: ['latin'], weight: ['500', '700'], variable: '--font-jost', display: 'swap', preload: false });
const faceWonderwud = Fraunces({ subsets: ['latin'], weight: ['500', '700'], variable: '--font-fraunces', display: 'swap', preload: false });
const faceGeneral = Bodoni_Moda({ subsets: ['latin'], weight: ['500', '700'], variable: '--font-bodoni', display: 'swap', preload: false });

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
  applicationName: 'INDFURN Staff',
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'INDFURN Staff' },
  icons: {
    icon: [{ url: '/icons/team-192.png', sizes: '192x192', type: 'image/png' }],
    apple: [{ url: '/icons/team-apple-180.png', sizes: '180x180', type: 'image/png' }],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Light only (DESIGN.md): the three palettes are gallery-light, so the browser chrome stays Alabaster whatever the phone's setting.
  themeColor: '#F4F1EB',
  colorScheme: 'light',
  // No viewportFit: 'cover'. The top bars (staff, Team, owner) do not pad for env(safe-area-inset-top), so content would slide under a notch.
};

/** Keeps Chrome's install event if it fires before React hydrates; InstallAppButton picks it up from window.__indfurnInstall. */
const INSTALL_INIT = `addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__indfurnInstall=e;});`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const publicCard = await isPublicCard();
  const nonce = (await headers()).get('x-nonce') ?? undefined; // set by the middleware's Content-Security-Policy
  return (
    <html lang="en-IN" className={`${sans.variable} ${serif.variable} ${wordmark.variable} ${faceVesla.variable} ${faceWonderwud.variable} ${faceGeneral.variable}`} suppressHydrationWarning>
      <head>
        {publicCard ? null : <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: INSTALL_INIT }} />}
      </head>
      <body className="min-h-dvh antialiased">
        <MotionProvider>{children}</MotionProvider>
        {publicCard ? null : <ServiceWorkerRegister />}
      </body>
    </html>
  );
}
