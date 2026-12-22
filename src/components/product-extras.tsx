'use client';

import { useState } from 'react';
import { ChevronRight, FileText, Play } from 'lucide-react';
import { FloatingDialog } from '@/components/floating-dialog';
import { ColourSwatch } from '@/components/ui/colour-swatch';
import type { MtoShade, ProductExtras } from '@/lib/product-extras-shared';

/*
 * Migration 057 on the product page, staff and dealer alike. View only: nothing here adds to a quotation or a cart, and
 * nothing is a price. The video is not mounted, so not one byte of it is fetched, until Play is tapped.
 */

const ROW = 'press flex min-h-12 w-full items-center gap-3 rounded-card border border-line bg-surface px-4 py-2 text-left text-sm font-semibold text-ink transition-colors hover:bg-tint';

/** "Made to order" and the assembly guide, under the product's actions. Renders nothing when there is neither. */
export function ExtrasActions({ extras, priced }: { extras: ProductExtras; /** This screen is showing prices: only then may the made-to-order note mention pricing. */ priced: boolean }) {
  if (!extras.shades.length && !extras.guide) return null;
  return (
    <div className="flex w-full flex-col gap-2">
      {extras.shades.length ? <MadeToOrder shades={extras.shades} priced={priced} /> : null}
      {extras.guide ? (
        <a href={extras.guide} target="_blank" rel="noopener noreferrer" className={ROW}>
          <FileText className="size-4 shrink-0 text-muted" strokeWidth={1.75} aria-hidden />
          <span className="min-w-0 flex-1">Assembly guide (PDF)</span>
        </a>
      ) : null}
    </div>
  );
}

function MadeToOrder({ shades, priced }: { shades: MtoShade[]; priced: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={ROW} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="flex shrink-0 gap-1" aria-hidden>
          {shades.slice(0, 4).map((s) => (
            <ColourSwatch key={s.id} hex={s.hex} image={s.photo} size="chip" />
          ))}
        </span>
        <span className="min-w-0 flex-1">
          Made to order <span className="font-normal text-muted tabular-nums">· {shades.length === 1 ? '1 shade' : `${shades.length} shades`}</span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
      </button>
      <FloatingDialog open={open} onClose={() => setOpen(false)} title="Made-to-order colours" size="lg" focusSelector={null}>
        <ul className="flex flex-col gap-1 rounded-field bg-tint px-4 py-3 text-sm font-medium text-ink">
          <li>Additional production time applies.</li>
          <li>{priced ? 'Pricing may vary; please contact our sales team for a quotation.' : 'Please contact our sales team for details.'}</li>
        </ul>
        <ul className="grid grid-cols-3 gap-x-3 gap-y-4 sm:grid-cols-4">
          {shades.map((s) => (
            <li key={s.id} className="flex min-w-0 flex-col items-center gap-2 text-center">
              <ColourSwatch hex={s.hex} image={s.photo} size="large" />
              <span className="w-full text-xs break-words text-ink-2">{s.name}</span>
            </li>
          ))}
        </ul>
      </FloatingDialog>
    </>
  );
}

/** A metered or slow line: the person presses play in the player themselves, so nothing starts by surprise. */
function onSlowLine(): boolean {
  const line = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return Boolean(line?.saveData || (line?.effectiveType && line.effectiveType !== '4g'));
}

export function ProductVideo({
  src,
  poster,
  name,
  protect = false,
  marks,
}: {
  src: string;
  /** The product's main photo (already on the page). */
  poster: string | null;
  name: string;
  /** No download or photo menu (the dealer portal and marked staff logins). */
  protect?: boolean;
  /** Watermark and reference, drawn over the frame; they never take a touch. */
  marks?: React.ReactNode;
}) {
  // null = not asked for yet; otherwise whether it may start by itself.
  const [play, setPlay] = useState<{ auto: boolean } | null>(null);
  return (
    <section aria-labelledby="video-h" className="flex flex-col gap-3 border-t border-line pt-8">
      <h2 id="video-h" className="font-display text-xl font-bold tracking-[-0.02em] text-ink">
        Product video
      </h2>
      <div className="relative aspect-video w-full max-w-2xl overflow-hidden rounded-gallery bg-tint">
        {play ? (
          <video
            src={src}
            controls
            playsInline
            preload="none"
            autoPlay={play.auto}
            aria-label={`${name} video`}
            controlsList={protect ? 'nodownload noremoteplayback' : undefined}
            disablePictureInPicture={protect}
            onContextMenu={protect ? (e) => e.preventDefault() : undefined}
            // One player at a time.
            onPlay={(e) => document.querySelectorAll('video').forEach((v) => v !== e.currentTarget && v.pause())}
            className="size-full bg-scrim object-contain"
          />
        ) : (
          <button type="button" onClick={() => setPlay({ auto: !onSlowLine() })} aria-label={`Play the ${name} video`} className="group relative flex size-full items-center justify-center">
            {poster ? <img src={poster} alt="" draggable={!protect} loading="lazy" decoding="async" className="absolute inset-0 size-full object-contain" /> : null}
            <span className="glass-scrim relative flex size-16 items-center justify-center rounded-full text-on-scrim transition-transform duration-200 group-hover:scale-105 motion-reduce:transition-none">
              <Play className="ml-0.5 size-6 fill-current" aria-hidden />
            </span>
          </button>
        )}
        {marks ? <div className="pointer-events-none absolute inset-0 flex items-start justify-center pt-2">{marks}</div> : null}
      </div>
    </section>
  );
}
