import { cn, initialsOf } from '@/lib/utils';

/** A person's round portrait, or their initials. Decorative: the name is always next to it or on the control around it. */
export function Avatar({ name, src, className }: { name: string; src: string | null; className?: string }) {
  const shape = cn('size-10 shrink-0 rounded-full ring-1 ring-line', className);
  return src ? (
    <img src={src} alt="" width={96} height={96} className={cn(shape, 'object-cover')} />
  ) : (
    <span aria-hidden className={cn(shape, 'flex items-center justify-center bg-primary text-xs font-semibold text-on-primary')}>
      {initialsOf(name)}
    </span>
  );
}
