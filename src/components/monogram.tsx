import { cn } from '@/lib/utils';

/** The initials of the first two words that start with a letter or digit ("Kottayam Homes" → KH). */
export function initialsOf(name: string): string {
  const words = name.split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+/u, '')).filter(Boolean);
  const first = words[0] ?? '';
  return ((first.match(/./u)?.[0] ?? '') + (words[1]?.match(/./u)?.[0] ?? '')).toUpperCase() || '–';
}

/** A quiet circle with the customer's initials. Decorative: the name always stands beside it. */
export function Monogram({ name, className }: { name: string; className?: string }) {
  return (
    <span aria-hidden translate="no" className={cn('flex size-11 shrink-0 items-center justify-center rounded-full border border-line bg-tint text-sm font-semibold tracking-[0.02em] text-ink-2', className)}>
      {initialsOf(name)}
    </span>
  );
}
