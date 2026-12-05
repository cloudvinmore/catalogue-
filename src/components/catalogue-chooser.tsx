import Link from 'next/link';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { BRAND_DISPLAY, type BrandView } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';

/** What the chooser shows for one collection: a lead photo, up to three thumbnails and the piece count. Never a price. */
export type ChooserPreview = { image: string | null; thumbs: string[]; count: number };

/**
 * The two collections as tall photographic portals. Each card renders in its OWN palette (`data-brand-theme` on the card), so
 * the hover glow, the fallback light study and the accent ring are VESLA terracotta or Wonderwud forest and brass. The photo
 * sits under a bottom scrim (on-scrim text stays AA over any photo); on hover it slowly zooms, the card lifts and the pill rises.
 */
const PORTALS = [
  {
    view: 'WESTLA',
    theme: 'vesla',
    ring: 'group-hover:ring-primary/80',
    glow: 'hover:shadow-[0_32px_72px_-28px_color-mix(in_srgb,var(--primary)_65%,transparent)]',
    name: 'pl-[0.2em] tracking-[0.2em] uppercase font-semibold',
  },
  {
    view: 'WONDERWOOD',
    theme: 'wonderwud',
    ring: 'group-hover:ring-gold/85',
    glow: 'hover:shadow-[0_32px_72px_-28px_color-mix(in_srgb,var(--gold)_60%,transparent)]',
    name: 'tracking-[-0.01em] font-semibold',
  },
] as const satisfies readonly { view: BrandView; theme: string; ring: string; glow: string; name: string }[];

const TILES = [
  { view: 'BOTH', label: 'All brands', note: 'VESLA, Wonderwud and General' },
  { view: 'GENERAL', label: 'General collection', note: 'General on its own' },
] as const satisfies readonly { view: BrandView; label: string; note: string }[];

const pieces = (n: number) => `${n.toLocaleString('en-IN')} ${n === 1 ? 'piece' : 'pieces'}`;

/**
 * Quick-reference mode: no customer visit is active and no catalogue has been picked, so staff choose a collection without
 * creating a dummy customer. Server-rendered; the CSS `stagger-in` entrance runs on first paint (never hidden if a script
 * fails). The current pool keeps a brighter ring.
 */
export function CatalogueChooser({
  current,
  previews,
  className,
}: {
  current: BrandView;
  previews: Partial<Record<BrandView, ChooserPreview>> | null;
  className?: string;
}) {
  return (
    <section aria-labelledby="choose-h" className={cn('flex flex-col gap-5 md:gap-6', className)}>
      <h2 id="choose-h" className="reveal font-display text-[30px] leading-none font-medium tracking-[-0.01em] text-ink md:text-[38px]">
        Choose a collection
      </h2>

      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:gap-6">
        {PORTALS.map((p, i) => {
          const brand = BRAND_DISPLAY[p.view];
          const preview = previews?.[p.view];
          const active = current === p.view;
          return (
            <li key={p.view} className="stagger-in flex" style={{ '--i': i } as React.CSSProperties}>
              <Link
                href={`/catalogue?brand=${p.view}`}
                data-brand-theme={p.theme}
                data-cursor="explore"
                aria-current={active ? 'true' : undefined}
                className={cn(
                  'group relative isolate flex min-h-[300px] w-full flex-col justify-end overflow-hidden rounded-gallery bg-scrim shadow-lift transition-[translate,box-shadow] duration-500 ease-[var(--ease-arch)] hover:-translate-y-1.5 active:translate-y-0 sm:min-h-[380px] lg:min-h-[460px] motion-reduce:hover:translate-y-0',
                  p.glow,
                )}
              >
                {preview?.image ? (
                  <img
                    src={preview.image}
                    alt=""
                    decoding="async"
                    fetchPriority={i === 0 ? 'high' : undefined}
                    width={900}
                    height={1100}
                    className="absolute inset-0 -z-20 size-full object-cover object-[50%_80%] transition-transform duration-[1400ms] ease-[var(--ease-arch)] group-hover:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                  />
                ) : (
                  // No photo yet: a light study in the collection's own colours.
                  <span
                    aria-hidden
                    className="absolute inset-0 -z-20 transition-transform duration-[1400ms] ease-[var(--ease-arch)] group-hover:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                    style={{
                      backgroundImage:
                        'radial-gradient(90% 70% at 18% 8%, color-mix(in srgb, var(--gold) 55%, transparent), transparent 60%), radial-gradient(70% 60% at 100% 100%, color-mix(in srgb, var(--primary) 70%, black), transparent 70%), linear-gradient(155deg, var(--primary), color-mix(in srgb, var(--primary) 35%, black))',
                    }}
                  />
                )}
                {/* Bottom scrim: keeps the name and tagline at AA over any photo. */}
                <span aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-t from-scrim/90 via-scrim/35 to-scrim/0" />
                {/* Accent ring: a hairline at rest, the collection colour on hover (brighter for the current pool). */}
                <span
                  aria-hidden
                  className={cn(
                    'pointer-events-none absolute inset-0 rounded-gallery ring-inset transition-[box-shadow] duration-500 group-hover:ring-2',
                    active ? 'ring-2 ring-on-scrim/50' : 'ring-1 ring-on-scrim/15',
                    p.ring,
                  )}
                />

                {preview?.count ? (
                  <span className="glass-scrim absolute top-4 left-4 rounded-full px-3 py-1.5 text-xs font-semibold text-on-scrim tabular-nums sm:top-5 sm:left-5">
                    {pieces(preview.count)}
                  </span>
                ) : null}

                <span className="flex flex-col gap-4 p-6 sm:p-7 lg:p-9">
                  <span
                    translate="no"
                    className="flex flex-col gap-2 transition-transform duration-500 ease-[var(--ease-arch)] group-hover:-translate-y-1 motion-reduce:transition-none motion-reduce:group-hover:translate-y-0"
                  >
                    <span className={cn('font-display text-[46px] leading-[0.95] text-on-scrim sm:text-[52px] lg:text-[64px]', p.name)}>{brand.name}</span>
                    {brand.tagline ? <span className="max-w-xs text-[15px] text-pretty text-on-scrim/85">{brand.tagline}</span> : null}
                  </span>
                  <span className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs font-medium text-on-scrim/80">Includes General</span>
                    <span className="glass-scrim inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold text-on-scrim transition-[translate,background-color] duration-500 ease-[var(--ease-arch)] group-hover:-translate-y-1 group-hover:bg-scrim/80 motion-reduce:group-hover:translate-y-0">
                      Explore
                      <ArrowUpRight aria-hidden className="size-4 transition-transform duration-500 ease-[var(--ease-arch)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 motion-reduce:transition-none" />
                    </span>
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>

      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:gap-6">
        {TILES.map((t, i) => {
          const preview = previews?.[t.view];
          const active = current === t.view;
          const thumbs: (string | null)[] = preview?.thumbs.length ? preview.thumbs : [null, null, null];
          return (
            <li key={t.view} className="stagger-in flex" style={{ '--i': i + 2 } as React.CSSProperties}>
              <Link
                href={`/catalogue?brand=${t.view}`}
                aria-current={active ? 'true' : undefined}
                className={cn(
                  'group flex min-h-24 w-full items-center gap-4 rounded-panel border bg-surface p-3 pr-5 shadow-contact transition-[translate,box-shadow,border-color] duration-300 ease-[var(--ease-arch)] hover:-translate-y-0.5 hover:shadow-lift active:translate-y-0 sm:p-4 sm:pr-6 motion-reduce:hover:translate-y-0',
                  active ? 'border-primary/45' : 'border-line hover:border-line-strong',
                )}
              >
                <span className="flex shrink-0 -space-x-5" aria-hidden>
                  {thumbs.map((src, n) => (
                    <span
                      key={n}
                      className="relative size-16 overflow-hidden rounded-field bg-tint ring-2 ring-surface transition-transform duration-300 ease-[var(--ease-arch)] group-hover:translate-x-[calc(var(--n)*4px)] sm:size-[4.5rem] motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
                      style={{ '--n': n, zIndex: 3 - n } as React.CSSProperties}
                    >
                      {src ? <img src={src} alt="" loading="lazy" decoding="async" width={144} height={144} className="size-full object-cover object-[50%_80%]" /> : null}
                    </span>
                  ))}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span translate="no" className="truncate font-display text-[24px] leading-tight font-semibold text-ink">
                    {t.label}
                  </span>
                  <span className="truncate text-xs text-muted">{preview?.count ? pieces(preview.count) : t.note}</span>
                </span>
                <ArrowRight
                  aria-hidden
                  strokeWidth={1.7}
                  className="size-5 shrink-0 text-ink-2 transition-[translate,color] duration-300 ease-[var(--ease-arch)] group-hover:translate-x-1 group-hover:text-primary motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
                />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
