import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[60dvh] max-w-md flex-col items-start justify-center gap-3 px-4">
      <h1 className="text-xl font-bold">Nothing found here</h1>
      <p className="text-sm text-muted">The SKU or page does not exist, or the product is hidden. Scan again or search by name.</p>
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
