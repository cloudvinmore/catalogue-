import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { BRAND_VIEW_LABEL, type BrandView } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';

/** `note` only where the name alone leaves a question: VESLA and Wonderwud both include the General products. */
const CHOICES: { view: BrandView; note?: string; dot?: string }[] = [
  { view: 'WESTLA', note: '+ General', dot: 'bg-brand-vesla' },
  { view: 'WONDERWOOD', note: '+ General', dot: 'bg-brand-wonderwud' },
  { view: 'BOTH' },
  { view: 'GENERAL', dot: 'bg-brand-general' },
];

/**
 * Quick-reference mode: no customer visit is active and no catalogue has been picked, so staff can look
 * something up without creating a dummy customer.
 */
export function CatalogueChooser({ current, className }: { current: BrandView; className?: string }) {
  return (
    <section aria-labelledby="choose-h" className={cn('flex flex-col gap-4', className)}>
      <h2 id="choose-h" className="font-display text-lg font-semibold tracking-[-0.02em] text-ink">
        Choose your catalogue
      </h2>
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {CHOICES.map((c) => {
          const active = current === c.view;
          return (
            <li key={c.view} className="flex">
              <Link
                href={`/catalogue?brand=${c.view}`}
                aria-current={active ? 'true' : undefined}
                className={cn(
                  'group relative flex min-h-[7rem] w-full flex-col justify-between gap-3 rounded-[24px] p-5 transition-colors duration-200',
                  active ? 'bg-primary text-on-primary' : 'bg-tint text-ink hover:bg-soft',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={cn('size-2 rounded-full', c.dot ?? (active ? 'bg-on-primary/50' : 'bg-ink/20'))} aria-hidden />
                  <span
                    aria-hidden
                    className={cn(
                      'flex size-8 items-center justify-center rounded-full transition-colors',
                      active ? 'bg-on-primary/15 text-on-primary' : 'bg-surface text-ink group-hover:bg-primary group-hover:text-on-primary',
                    )}
                  >
                    <ArrowUpRight className="size-4" strokeWidth={1.7} />
                  </span>
                </div>
                <span translate="no" className="flex flex-col gap-0.5">
                  <span className={cn('font-display text-xl leading-tight font-bold tracking-[-0.03em]', c.view === 'WESTLA' && 'tracking-[0.04em] uppercase')}>
                    {BRAND_VIEW_LABEL[c.view]}
                  </span>
                  {c.note ? <span className={cn('text-xs leading-snug', active ? 'text-on-primary/75' : 'text-muted')}>{c.note}</span> : null}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
