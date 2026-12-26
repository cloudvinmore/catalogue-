import { Armchair, ScanLine } from 'lucide-react';
import Link from '@/components/app-link';
import { UnifiedSearchField } from '@/components/unified-search';
import { buttonVariants } from '@/components/ui/button';
import { navPlacement, shortcutClass } from '@/lib/nav';
import type { SessionProfile } from '@/lib/types';

/**
 * Find a product, on the Team's Home. Price-free, like everything the Team opens. The sticker scanner and the catalogue get a button
 * only where the dock does not already have them (one control per job).
 */
export function FindShortcuts({ profile }: { profile: SessionProfile }) {
  const links = [
    { href: '/scan', label: 'Scan a sticker', Icon: ScanLine },
    { href: '/catalogue', label: 'Catalogue', Icon: Armchair },
  ].filter((l) => shortcutClass(navPlacement(profile, l.href)) !== null);
  return (
    <section aria-labelledby="ops-find" className="flex flex-col gap-3">
      <h2 id="ops-find" className="text-[15px] font-semibold text-ink">
        Find a product
      </h2>
      <UnifiedSearchField />
      {links.length ? (
        <div className="flex flex-wrap gap-2">
          {links.map(({ href, label, Icon }) => (
            <Link key={href} href={href} className={buttonVariants({ variant: 'outline', className: 'flex-1' })}>
              <Icon aria-hidden /> {label}
            </Link>
          ))}
        </div>
      ) : null}
    </section>
  );
}
