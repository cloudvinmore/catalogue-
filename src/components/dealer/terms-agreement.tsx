import { DEALER_TERMS, DEALER_TERMS_TITLE, DEALER_TERMS_UPDATED, DEALER_TERMS_VERSION } from '@/lib/dealer/shared';

/**
 * The dealer agreement as a document: title, which version this is and who it binds, then the numbered clauses. Used on the
 * activation screen and /dealer/terms, so both always show the same wording.
 */
export function TermsAgreement({ firm, dealerId, headingLevel: Heading = 'h2' }: { firm: string; dealerId: string; headingLevel?: 'h1' | 'h2' | 'h3' }) {
  const facts: [string, string][] = [
    ['Firm', firm],
    ['Dealer ID', dealerId],
    ['Version', String(DEALER_TERMS_VERSION)],
    ['Last updated', DEALER_TERMS_UPDATED],
  ];
  return (
    <article className="flex flex-col">
      <Heading className="font-display text-2xl leading-tight font-bold tracking-[-0.02em] text-balance text-ink">{DEALER_TERMS_TITLE}</Heading>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-y border-line-strong py-3">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="text-sm font-semibold break-words text-ink tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <ol className="divide-y divide-line">
        {DEALER_TERMS.map((clause, i) => (
          <li key={clause.title} className="grid grid-cols-[1.75rem_minmax(0,1fr)] py-4 last:pb-0">
            <span aria-hidden className="text-sm font-bold text-ink tabular-nums">
              {i + 1}.
            </span>
            <p className="max-w-[65ch] text-sm leading-relaxed text-pretty text-ink-2">
              <strong className="mb-1 block font-bold text-ink">{clause.title}</strong>
              {clause.body}
            </p>
          </li>
        ))}
      </ol>
    </article>
  );
}
