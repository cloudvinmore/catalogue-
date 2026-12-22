import { headers } from 'next/headers';
import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';

export default async function NotFound() {
  // Next sends this tree along with every page, so on a public ID card it must not carry links into the app.
  if ((await headers()).get('x-public-card') === '1') return <main className="px-5 py-10 text-center text-sm text-muted">Page not available.</main>;
  return (
    <main className="mx-auto flex min-h-[60dvh] max-w-md flex-col items-start justify-center gap-3 px-4">
      <h1 className="page-title">Page not available</h1>
      <p className="text-sm text-muted">Scan again or search by product name.</p>
      <div className="flex gap-2">
        <Link href="/scan" className={buttonVariants()}>
          Scan again
        </Link>
        <Link href="/" className={buttonVariants({ variant: 'outline' })}>
          Home
        </Link>
      </div>
    </main>
  );
}
