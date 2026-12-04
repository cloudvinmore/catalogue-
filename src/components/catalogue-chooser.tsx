import Link from 'next/link';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { BRAND_DISPLAY, BRAND_VIEW_LABEL, type BrandView } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';

/**
 * The two collections as showroom portals. Each card renders in its OWN palette (`data-brand-theme` on the card), so VESLA
 * arrives on porcelain with terracotta and Wonderwud on linen with forest and brass, before anything is tapped.
 * The inset hairline is the same mat as the sign-in doors and the hero: VESLA's in terracotta, Wonderwud's in brass.
 */
const PORTALS = [
  { view: 'WESTLA', theme: 'vesla', mat: 'border-primary/25 group-hover:border-primary/45', dot: 'bg-primary', name: 'pl-[0.18em] text-[26px] font-semibold tracking-[0.18em] uppercase md:text-[30px]' },
  { view: 'WONDERWOOD', theme: 'wonderwud', mat: 'border-gold/45 group-hover:border-gold/75', dot: 'bg-gold', name: 'text-[28px] font-bold tracking-[-0.035em] md:text-[32px]' },
] as const satisfies readonly { view: BrandView; theme: string; mat: string; dot: string; name: string }[];

/** The quieter pair under the portals: everything together, or the General range on its own. */
const SECONDARY = [
  { view: 'BOTH', dots: ['bg-brand-vesla', 'bg-brand-wonderwud', 'bg-brand-general'] },
  { view: 'GENERAL', dots: ['bg-brand-general'] },
] as const satisfies readonly { view: BrandView; dots: readonly string[] }[];

/**
 * Quick-reference mode: no customer visit is active and no catalogue has been picked, so staff can look something up without
 * creating a dummy customer. Server-rendered; the CSS `stagger-in` entrance runs on first paint (no wait for JavaScript, and
 * the cards are never hidden if a script fails). The current pool is marked with a stronger edge.
 */
export function CatalogueChooser({ current, className }: { current: BrandView; className?: string }) {
  return (
    <section aria-labelledby="choose-h" className={cn('flex flex-col gap-4', className)}>
      <h2 id="choose-h" className="reveal font-display text-lg font-semibold tracking-[-0.02em] text-ink">
        Choose your catalogue
      </h2>

      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:gap-4">
        {PORTALS.map((p, i) => {
          const brand = BRAND_DISPLAY[p.view];
          const active = current === p.view;
          return (
            <li key={p.view} className="stagger-in flex" style={{ '--i': i } as React.CSSProperties}>
              <Link
                href={`/catalogue?brand=${p.view}`}
                data-brand-theme={p.theme}
                aria-current={active ? 'true' : undefined}
                className={cn(
                  'press group relative isolate flex min-h-[8.5rem] w-full flex-col justify-between gap-6 overflow-hidden rounded-gallery border bg-surface p-5 shadow-contact transition-[box-shadow,border-color,transform] duration-300 ease-[var(--ease-arch)] hover:shadow-lift sm:min-h-[11rem] sm:p-6 md:min-h-[12.5rem]',
                  active ? 'border-primary/45' : 'border-line',
                )}
              >
                {/* The mat: a hairline set 7px in (gallery radius less 7px, concentric). */}
                <span aria-hidden className={cn('pointer-events-none absolute inset-[7px] rounded-[calc(var(--radius-gallery)-7px)] border transition-colors duration-300', p.mat)} />

                <span className="relative flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2 text-xs font-semibold text-ink-2">
                    <span className={cn('size-2 rounded-full', p.dot)} aria-hidden />
                    Includes General
                  </span>
                  <ArrowUpRight
                    aria-hidden
                    strokeWidth={1.6}
                    className="size-5 text-ink-2 transition-transform duration-300 ease-[var(--ease-arch)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-primary motion-reduce:transition-none"
                  />
                </span>

                <span translate="no" className="relative flex flex-col gap-1.5">
                  <span className={cn('font-display leading-none text-primary', p.name)}>{brand.name}</span>
                  {brand.tagline ? <span className="text-sm text-pretty text-ink-2">{brand.tagline}</span> : null}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>

      <ul className="grid grid-cols-2 gap-3 md:gap-4">
        {SECONDARY.map((s, i) => {
          const active = current === s.view;
          return (
            <li key={s.view} className="stagger-in flex" style={{ '--i': i + 2 } as React.CSSProperties}>
              <Link
                href={`/catalogue?brand=${s.view}`}
                aria-current={active ? 'true' : undefined}
                className={cn(
                  'press group flex min-h-14 w-full items-center justify-between gap-3 rounded-card border bg-surface/70 px-4 shadow-contact transition-[background-color,border-color,box-shadow,transform] duration-200 hover:bg-surface hover:shadow-lift sm:px-5',
                  active ? 'border-primary/45' : 'border-line',
                )}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="flex shrink-0 -space-x-0.5" aria-hidden>
                    {s.dots.map((d) => (
                      <span key={d} className={cn('size-2 rounded-full ring-2 ring-surface', d)} />
                    ))}
                  </span>
                  <span translate="no" className="truncate text-[15px] font-semibold tracking-[-0.01em] text-ink">
                    {BRAND_VIEW_LABEL[s.view]}
                  </span>
                </span>
                <ArrowRight aria-hidden strokeWidth={1.7} className="size-4 shrink-0 text-ink-2 transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
