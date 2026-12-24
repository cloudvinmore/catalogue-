import { monogram } from '@/lib/qr/monogram';
import { cn } from '@/lib/utils';

/**
 * A dealer login's face: their own photo (cropped to the circle), else the firm's logo (shown whole on white), else the firm's
 * initials. Decorative: whatever holds it names the person or the firm.
 */
export function DealerAvatar({ name, photo, logo, className }: { name: string; photo?: string | null; logo?: string | null; className?: string }) {
  const src = photo || logo;
  return (
    <span aria-hidden className={cn('grid size-10 shrink-0 place-items-center overflow-hidden rounded-full border border-line bg-surface text-sm font-semibold text-ink-2', className)}>
      {src ? <img src={src} alt="" draggable={false} decoding="async" className={photo ? 'size-full object-cover object-[50%_28%]' : 'size-full object-contain p-[12%]'} /> : monogram(name)}
    </span>
  );
}
