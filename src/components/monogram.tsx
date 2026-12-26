import { cn } from '@/lib/utils';

const JOINING = new Set(['and', 'of', 'the', '&']);

/** A firm's or person's initials, always two letters: its first two real words ("Kottayam Homes" → KH, "Harbor and Pine" → HP), or the first two letters of a single word ("Asha" → AS). */
function monogramOf(name: string): string {
  const words = name.split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+/u, '')).filter(Boolean);
  const real = words.filter((w) => !JOINING.has(w.toLowerCase()));
  const [first, second] = real.length ? real : words;
  if (!first) return '–';
  return (second ? Array.from(first)[0] + Array.from(second)[0] : Array.from(first).slice(0, 2).join('')).toUpperCase();
}

/** A quiet circle with the customer's initials. Decorative: the name always stands beside it. */
export function Monogram({ name, className }: { name: string; className?: string }) {
  return (
    <span aria-hidden translate="no" className={cn('flex size-11 shrink-0 items-center justify-center rounded-full border border-line bg-tint text-sm font-semibold tracking-[0.02em] text-ink-2', className)}>
      {monogramOf(name)}
    </span>
  );
}
