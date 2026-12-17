import { cn } from '@/lib/utils';

/** The quiet line above search results that are the nearest spellings, not real matches (`closest` from the search APIs). */
export function ClosestMatchesNote({ term, className }: { term: string; className?: string }) {
  return (
    <p role="status" className={cn('text-xs break-words text-muted', className)}>
      Showing closest matches for “{term}”
    </p>
  );
}
