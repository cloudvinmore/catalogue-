import { monogram } from '@/lib/qr/monogram';
import { cn } from '@/lib/utils';

/** The round portrait, or initials inside a dashed ring: a gap still to be photographed. */
export function Portrait({ name, src, className }: { name: string; src: string | null; className?: string }) {
  return src ? (
    <img src={src} alt="" width={96} height={96} loading="lazy" className={cn('shrink-0 rounded-full object-cover ring-1 ring-line', className)} />
  ) : (
    <span aria-hidden className={cn('flex shrink-0 items-center justify-center rounded-full border border-dashed border-line-strong bg-paper font-display text-2xl font-bold text-muted', className)}>
      {monogram(name)}
    </span>
  );
}
