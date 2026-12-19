import { ArrowRight } from 'lucide-react';

/** The dealer's answer to "where is my complaint?": what is happening now, and in a smaller line what comes next. */
export function StageCard({ now, next }: { now: string; next: string | null }) {
  return (
    <section aria-label="Current stage" className="rounded-card border border-line bg-surface p-4 shadow-contact sm:p-5">
      <p className="font-display text-[22px] leading-snug font-semibold text-balance break-words">{now}</p>
      {next ? (
        <p className="mt-2 flex items-start gap-1.5 text-sm text-pretty text-ink-2">
          <ArrowRight className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
          <span>{next}</span>
        </p>
      ) : null}
    </section>
  );
}
