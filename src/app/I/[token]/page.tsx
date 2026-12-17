import PublicStaffCardPage from '@/app/id/[token]/page';

/*
 * The same public staff card as /id/<token>, at the address a card's QR holds: HTTPS://<HOST>/I/<TOKEN>. Upper case lets
 * the QR use alphanumeric mode (a smaller grid, bigger dots); tokens are stored in lower case. Middleware treats /I/ and
 * /id/ as one: public, rate limited together, no-store, noindex, no trace of the app.
 */

export const dynamic = 'force-dynamic';
export { metadata } from '@/app/id/[token]/page';

export default function ShortStaffCardPage({ params }: { params: Promise<{ token: string }> }) {
  return PublicStaffCardPage({ params: params.then(({ token }) => ({ token: token.toLowerCase() })) });
}
