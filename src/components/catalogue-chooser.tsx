import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { BRAND_DISPLAY, type BrandView } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';

/** What the chooser shows for one pool: a lead photo and the piece count. Never a price. */
export type ChooserPreview = { image: string | null; count: number };

/**
 * Three photographic portals. VESLA and Wonderwud stand side by side at every width; General lies full width below them.
 * Each card renders in its OWN palette (`data-brand-theme` on the card), so the hover glow, the fallback light study and the
 * accent ring are that brand's. The photo sits under a bottom scrim (on-scrim text stays AA over any photo).
 */
const PORTALS = [
  {
    view: 'WESTLA',
    theme: 'vesla',
    ring: 'group-hover:ring-primary/80',
    glow: 'hover:shadow-[0_32px_72px_-28px_color-mix(in_srgb,var(--primary)_65%,transparent)]',
    // The official wordmark, white on the photo scrim. Phone heights scale with the viewport so it fits the half-width card.
    logo: { src: '/brands/vesla-white.png', width: 644, height: 116, size: 'h-[clamp(1rem,5.3vw,1.5rem)] sm:h-7 lg:h-8' },
  },
  {
    view: 'WONDERWOOD',
    theme: 'wonderwud',
    ring: 'group-hover:ring-gold/85',
    glow: 'hover:shadow-[0_32px_72px_-28px_color-mix(in_srgb,var(--gold)_60%,transparent)]',
    logo: { src: '/brands/wonderwud-white.png', width: 1010, height: 175, size: 'h-[clamp(1.125rem,5.7vw,1.75rem)] sm:h-8 lg:h-10' },
  },
  {
    view: 'GENERAL',
    theme: 'default',
    ring: 'group-hover:ring-on-scrim/60',
    glow: 'hover:shadow-lift',
    logo: null,
  },
] as const satisfies readonly { view: BrandView; theme: string; ring: string; glow: string; logo: { src: string; width: number; height: number; size: string } | null }[];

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

      <ul className="grid grid-cols-2 gap-3 md:gap-6">
        {PORTALS.map((p, i) => {
          const brand = BRAND_DISPLAY[p.view];
          const preview = previews?.[p.view];
          const active = current === p.view;
          const wide = p.view === 'GENERAL';
          return (
            <li key={p.view} className={cn('stagger-in flex min-w-0', wide && 'col-span-2')} style={{ '--i': i } as React.CSSProperties}>
              <Link
                href={`/catalogue?brand=${p.view}`}
                data-brand-theme={p.theme}
                data-cursor="explore"
                aria-current={active ? 'true' : undefined}
                className={cn(
                  'group relative isolate flex w-full min-w-0 flex-col justify-end overflow-hidden rounded-gallery bg-scrim shadow-lift transition-[translate,box-shadow] duration-500 ease-[var(--ease-arch)] hover:-translate-y-1.5 active:translate-y-0 motion-reduce:hover:translate-y-0',
                  wide ? 'min-h-[180px] sm:min-h-[220px] lg:min-h-[260px]' : 'min-h-[270px] sm:min-h-[380px] lg:min-h-[460px]',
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
                <span aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-t from-scrim/90 via-scrim/45 to-scrim/0" />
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
                  <span className="glass-scrim absolute top-3 left-3 rounded-full px-3 py-1.5 text-xs font-semibold text-on-scrim tabular-nums sm:top-5 sm:left-5">
                    {pieces(preview.count)}
                  </span>
                ) : null}

                <span className={cn('flex flex-col gap-3 p-3.5 sm:gap-4 sm:p-7', wide ? 'sm:flex-row sm:items-end sm:justify-between lg:p-9' : 'lg:p-9')}>
                  <span
                    translate="no"
                    className="flex min-w-0 flex-col gap-1.5 transition-transform duration-500 ease-[var(--ease-arch)] group-hover:-translate-y-1 motion-reduce:transition-none motion-reduce:group-hover:translate-y-0 sm:gap-2"
                  >
                    {p.logo ? (
                      <img
                        src={p.logo.src}
                        alt={brand.name}
                        width={p.logo.width}
                        height={p.logo.height}
                        decoding="async"
                        className={cn('w-auto max-w-full self-start object-contain object-left drop-shadow-md', p.logo.size)}
                      />
                    ) : (
                      <span className="font-display text-[clamp(1.5rem,7.4vw,2rem)] leading-[0.95] font-semibold tracking-[-0.01em] text-on-scrim sm:text-[48px] lg:text-[64px]">{brand.name}</span>
                    )}
                    {brand.tagline ? <span className="max-w-xs text-xs text-pretty text-on-scrim/85 sm:text-[15px]">{brand.tagline}</span> : null}
                  </span>
                  <span className={cn('flex flex-wrap items-center justify-between gap-2 sm:gap-3', wide && 'sm:justify-end')}>
                    {wide ? null : <span className="hidden text-xs font-medium text-on-scrim/80 sm:inline">Includes General</span>}
                    <span className="glass-scrim inline-flex h-11 items-center gap-2 rounded-full px-4 text-[13px] font-semibold text-on-scrim transition-[translate,background-color] duration-500 ease-[var(--ease-arch)] group-hover:-translate-y-1 group-hover:bg-scrim/80 motion-reduce:group-hover:translate-y-0 sm:px-5 sm:text-sm">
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
      <p className="-mt-2 text-xs text-muted sm:hidden">VESLA and Wonderwud include General.</p>
    </section>
  );
}
