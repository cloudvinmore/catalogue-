import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { Bodoni_Moda, Cinzel, Figtree, Fraunces, Jost, Marcellus } from 'next/font/google';
import { MotionProvider } from '@/components/motion/motion-provider';
import { ServiceWorkerRegister } from '@/components/service-worker-register';
import './globals.css';

/** UI sans: labels, forms, tables, every price and every figure (₹ and tabular figures). */
const sans = Figtree({ subsets: ['latin'], weight: ['400', '500', '600', '700'], variable: '--font-figtree', display: 'swap' });
/** Display face for titles of 24px and above (`--font-display`). One weight only and no ₹: never for prices, numbers or small labels. */
const display = Marcellus({ subsets: ['latin'], weight: '400', variable: '--font-marcellus', display: 'swap' });
/** The INDFURN wordmark and nothing else (`.font-wordmark` in globals.css). Roman inscriptional capitals, self-hosted. */
const wordmark = Cinzel({ subsets: ['latin'], weight: ['600', '700'], variable: '--font-wordmark', display: 'swap' });
/**
 * Brand display faces (2026-12-21), two weights each (500 titles, 700 bold headings), Latin only, bound to semantic variables in globals.css:
 * VESLA (Vividly Modern) = Jost, a geometric architectural sans, set as `--font-display` inside `[data-brand-theme='vesla']`;
 * Wonderwud (natural character) = Fraunces, a soft warm serif, set the same way inside `[data-brand-theme='wonderwud']`;
 * General = Bodoni Moda, a sculptural high-contrast serif, used through `.face-general` (General has no theme of its own).
 * All brands, Home greetings and every other screen use Marcellus (`--font-display`).
 */
const faceVesla = Jost({ subsets: ['latin'], weight: ['500', '700'], variable: '--font-jost', display: 'swap', preload: false });
const faceWonderwud = Fraunces({ subsets: ['latin'], weight: ['500', '700'], variable: '--font-fraunces', display: 'swap', preload: false });
const faceGeneral = Bodoni_Moda({ subsets: ['latin'], weight: ['500', '700'], variable: '--font-bodoni', display: 'swap', preload: false });

/**
 * Staff app identity: manifest (src/app/manifest.webmanifest/route.ts), icons and the iOS home-screen title. /owner/login,
 * /ops/* and /dealer/* replace the manifest and app icons with their own. The root `src/app/favicon.ico`, `src/app/icon.png`
 * and `src/app/apple-icon.png` supply the INDFURN emblem tab icon (and the only icons on public ID cards).
 */
const isPublicCard = async () => (await headers()).get('x-public-card') === '1';

export async function generateMetadata(): Promise<Metadata> {
  // A public ID card (/id/*, /I/*) names no app: no manifest, install title, description or app icons — only the root INDFURN emblem favicon.
  if (await isPublicCard()) return { robots: { index: false, follow: false } };
  return STAFF_METADATA;
}

const STAFF_METADATA: Metadata = {
  title: { default: 'INDFURN Catalogue', template: '%s · INDFURN' },
  description: 'INDFURN internal showroom catalogue',
  robots: { index: false, follow: false },
  applicationName: 'Indfurn Team',
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'Indfurn Team' },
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
    <html lang="en-IN" className={`${sans.variable} ${display.variable} ${wordmark.variable} ${faceVesla.variable} ${faceWonderwud.variable} ${faceGeneral.variable}`} suppressHydrationWarning>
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
