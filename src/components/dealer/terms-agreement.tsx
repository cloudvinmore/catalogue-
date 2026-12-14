import { DEALER_TERMS, DEALER_TERMS_ACCEPT, DEALER_TERMS_TITLE, DEALER_TERMS_UPDATED, DEALER_TERMS_VERSION } from '@/lib/dealer/shared';
import { cn } from '@/lib/utils';

/*
 * The partner agreement as a document: a header (which version, and whom it binds), the numbered clauses, and the row that
 * accepts it. Used on the activation screen and /dealer/terms, so both always show the same wording.
 */

export function TermsHeader({ firm, partnerId, className }: { firm: string; partnerId: string; className?: string }) {
  return (
    <header className={cn('flex flex-col items-center gap-2 border-b border-line px-5 pt-6 pb-4 text-center sm:px-8', className)}>
      <h1 className="font-display text-[28px] leading-tight font-semibold text-balance text-ink">{DEALER_TERMS_TITLE}</h1>
      <p className="text-sm text-pretty text-muted">
        Prepared for <span className="font-semibold break-words text-ink">{firm}</span> ·{' '}
        <span className="font-semibold whitespace-nowrap text-ink tabular-nums" translate="no">
          {partnerId}
        </span>
      </p>
      <p className="rounded-full border border-gold/40 bg-gold-soft/50 px-3 py-1 text-xs font-semibold text-gold-ink tabular-nums">
        Version {DEALER_TERMS_VERSION} · {DEALER_TERMS_UPDATED}
      </p>
    </header>
  );
}

export function TermsClauses({ className }: { className?: string }) {
  return (
    <ol className={cn('divide-y divide-line px-5 sm:px-8', className)}>
      {DEALER_TERMS.map((clause, i) => (
        <li key={clause.title} className="grid grid-cols-[1.75rem_minmax(0,1fr)] py-5">
          <span aria-hidden className="font-display text-xl leading-6 font-semibold text-gold-ink">
            {i + 1}
          </span>
          <div className="max-w-[65ch]">
            <h2 className="text-sm leading-6 font-bold text-ink">{clause.title}</h2>
            <p className="mt-1.5 text-sm leading-[1.75] text-pretty text-ink-2">{clause.body}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** The acceptance row: the whole card is the target, and its edge says it is ticked. */
export function TermsAcceptRow({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className={cn('press flex min-h-14 cursor-pointer items-start gap-3 rounded-field border bg-surface p-3.5 text-sm text-pretty text-ink', checked ? 'border-primary' : 'border-field')}>
      <input type="checkbox" name="accept" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" />
      <span>{DEALER_TERMS_ACCEPT}</span>
    </label>
  );
}
