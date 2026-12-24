import { swatchBackground } from '@/lib/color-presets';
import { cn } from '@/lib/utils';

/** Tile size and corner. The corners stay square enough to read as a finish sample at every size, never as a dot. */
const SIZE = {
  /** Catalogue tile finish hints (12px). */
  dot: 'size-3 rounded-[calc(var(--radius-tag)-5px)]',
  /** Colour filter chips (20px). */
  chip: 'size-5 rounded-[calc(var(--radius-tag)-2px)]',
  /** The product page picker (32px, inside a 44px button). */
  tile: 'size-8 rounded-tag',
  /** The made-to-order shade library (64px). */
  large: 'size-16 rounded-field',
} as const;

/**
 * One finish sample, the same everywhere a colour is shown: a rounded square in its true unblurred colour.
 * `unavailable` draws a crisp corner-to-corner diagonal slash with a surface halo and ink core so it reads unmistakably on
 * light, mid-tone and dark pigments alike, alongside a slightly quieter frame. Decorative: whoever places it names the colour
 * (and says "out of stock") for assistive tech. Colours only, safe for every role. Server-safe.
 */
export function ColourSwatch({
  hex,
  name,
  image,
  unavailable = false,
  size = 'dot',
  className,
}: {
  hex: string | null;
  /** The colour's name: it fills a sample that has no value of its own. */
  name?: string;
  /** A texture photo (a made-to-order shade); the hex shows underneath while it loads. */
  image?: string | null;
  unavailable?: boolean;
  size?: keyof typeof SIZE;
  className?: string;
}) {
  const small = size === 'dot';
  return (
    <span
      aria-hidden
      data-unavailable={unavailable || undefined}
      className={cn(
        'relative inline-block shrink-0 overflow-hidden ring-1 ring-inset',
        unavailable ? 'ring-ink/25' : 'ring-ink/35',
        SIZE[size],
        className,
      )}
      style={{ background: swatchBackground(hex, name) }}
    >
      {image ? (
        <img src={image} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" />
      ) : null}
      {unavailable ? (
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false" className="absolute inset-0 size-full">
          <path d="M-2 102L102 -2" fill="none" stroke="var(--surface)" strokeOpacity={0.95} strokeWidth={small ? 3.5 : 5} vectorEffect="non-scaling-stroke" />
          <path d="M-2 102L102 -2" fill="none" stroke="var(--ink)" strokeWidth={small ? 1.25 : 1.75} vectorEffect="non-scaling-stroke" />
        </svg>
      ) : null}
    </span>
  );
}
