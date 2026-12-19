import { monogram } from '@/lib/qr/monogram';
import { cn } from '@/lib/utils';

/** The round portrait, or initials inside a dashed ring: a gap still to be photographed. */
export function Portrait({ name, src, className }: { name: string; src: string | null; className?: string }) {
  return src ? (
    <img src={src} alt="" width={96} height={96} crossOrigin="anonymous" loading="lazy" className={cn('shrink-0 rounded-full object-cover ring-1 ring-line', className)} />
  ) : (
    <span aria-hidden className={cn('flex shrink-0 items-center justify-center rounded-full border border-dashed border-line-strong bg-paper font-display text-2xl font-bold text-muted', className)}>
      {monogram(name)}
    </span>
  );
}

/**
 * The contact-sheet frame: a 4:5 portrait (the ID card's own proportion) with a neutral 10% photo edge, faces kept in the upper
 * third. A missing photo is a tinted frame with a dashed hairline and the initials, so gaps read at a glance down the sheet.
 */
export function PortraitFrame({ name, src, dim = false, className }: { name: string; src: string | null; dim?: boolean; className?: string }) {
  return (
    <span
      className={cn(
        'relative block aspect-[4/5] overflow-hidden rounded-panel bg-tint after:pointer-events-none after:absolute after:inset-0 after:rounded-panel after:ring-1 after:ring-black/10 after:ring-inset',
        className,
      )}
    >
      {src ? (
        <img src={src} alt="" width={320} height={400} crossOrigin="anonymous" loading="lazy" className={cn('size-full object-cover object-[50%_28%] transition-transform duration-500 ease-[var(--ease-out)] group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100', dim && 'opacity-60 grayscale')} />
      ) : (
        <span aria-hidden className="absolute inset-2 flex items-center justify-center rounded-[calc(var(--radius-panel)-8px)] border border-dashed border-line-strong font-display text-3xl font-bold text-muted">
          {monogram(name)}
        </span>
      )}
    </span>
  );
}
