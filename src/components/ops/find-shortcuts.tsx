import { Armchair, ScanLine } from 'lucide-react';
import Link from '@/components/app-link';
import { UnifiedSearchField } from '@/components/unified-search';
import { buttonVariants } from '@/components/ui/button';

/** Find a product, on the Team's Home: search, the sticker scanner and the catalogue. Price-free, like everything the Team opens. */
export function FindShortcuts() {
  return (
    <section aria-labelledby="ops-find" className="flex flex-col gap-3">
      <h2 id="ops-find" className="text-[15px] font-semibold text-ink">
        Find a product
      </h2>
      <UnifiedSearchField />
      <div className="grid grid-cols-2 gap-2">
        <Link href="/scan" className={buttonVariants({ variant: 'outline' })}>
          <ScanLine aria-hidden /> Scan a sticker
        </Link>
        <Link href="/catalogue" className={buttonVariants({ variant: 'outline' })}>
          <Armchair aria-hidden /> Catalogue
        </Link>
      </div>
    </section>
  );
}
