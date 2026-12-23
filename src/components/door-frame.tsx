import { cn } from '@/lib/utils';

/**
 * The sign-in doors' mat: a hairline frame inset from the viewport edge, like the mount around a print (from a tablet up: a phone has no room to spare). The same inset hairline
 * frames the Home hero, so the first and second screens share one gesture. Purely decorative. `tone="brass"` is the owner door's
 * double frame in the Wonderwud brass (the staff door keeps the neutral hairline), so the two doors are told apart at a glance.
 */
export function DoorFrame({ tone = 'hairline' }: { tone?: 'hairline' | 'brass' }) {
  const brass = tone === 'brass';
  return (
    <div aria-hidden className={cn('pointer-events-none fixed inset-5 hidden rounded-gallery border md:block', brass ? 'border-gold/45' : 'border-line')}>
      <div className={cn('absolute inset-1.5 rounded-[calc(var(--radius-gallery)-6px)] border', brass ? 'border-gold/25' : 'border-line/50')} />
    </div>
  );
}
