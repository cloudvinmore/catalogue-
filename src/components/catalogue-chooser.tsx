import Link from 'next/link';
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
 * Quick-reference mode: no customer visit is active and no catalogue has been picked, so staff can answer a phone enquiry or look
 * something up without creating a dummy customer. Picking one opens that pool with its palette; the compact switcher takes over after.
 * `current` is the pool the products below already show (the last one used, else all brands), marked so the two never disagree.
 */
export function CatalogueChooser({ current, className }: { current: BrandView; className?: string }) {
  return (
    <section aria-labelledby="choose-h" className={cn('flex flex-col gap-4', className)}>
      <h2 id="choose-h" className="font-display text-[26px] leading-tight font-medium tracking-[-0.01em]">
        Choose your catalogue
      </h2>
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {CHOICES.map((c) => (
          <li key={c.view} className="flex">
            <Link
              href={`/catalogue?brand=${c.view}`}
              aria-current={current === c.view ? 'true' : undefined}
              className={cn(
                'relative flex min-h-[6.5rem] w-full flex-col justify-between gap-3 rounded-2xl border p-4 transition-[background-color,border-color,transform] duration-200 active:scale-[0.985] md:min-h-[7.5rem] md:p-5',
                current === c.view ? 'border-primary bg-surface shadow-[0_0_0_1px_var(--primary)]' : 'border-line bg-surface hover:border-line-strong hover:bg-tint/40',
              )}
            >
              <span className={cn('size-2 rounded-full', c.dot ?? 'bg-transparent ring-1 ring-line-strong')} aria-hidden />
              <span translate="no" className="flex flex-col gap-0.5">
                <span className={cn('leading-tight text-ink', c.view === 'WESTLA' ? 'wordmark text-[19px]' : 'font-display text-[23px] font-semibold tracking-[-0.01em]')}>
                  {BRAND_VIEW_LABEL[c.view]}
                </span>
                {c.note ? <span className="text-[13px] leading-snug text-muted">{c.note}</span> : null}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
