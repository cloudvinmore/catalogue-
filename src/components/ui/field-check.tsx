import { Check } from 'lucide-react';

/** What a field says after it has been left: the problem in red, or a quiet green check. Renders nothing while there is neither. */
export function FieldCheck({ id, error, ok }: { id?: string; error?: string | null; ok?: string | null }) {
  if (error)
    return (
      <p id={id} role="alert" className="text-xs font-medium text-danger">
        {error}
      </p>
    );
  if (ok)
    return (
      <p id={id} className="fade-in flex items-center gap-1 text-xs font-medium text-ok">
        <Check className="size-3.5 shrink-0" strokeWidth={2.2} aria-hidden />
        {ok}
      </p>
    );
  return null;
}
