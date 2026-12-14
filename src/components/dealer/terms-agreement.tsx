'use client';

import { useState } from 'react';
import { LegalDocumentList } from '@/components/dealer/legal-document-list';
import { LegalReader } from '@/components/dealer/legal-reader';
import { ACCEPTANCE_RECORD_NOTE, LEGAL_SUMMARY, LEGAL_VERSION, acceptanceWording, type LegalSlug } from '@/lib/dealer/legal-documents';
import { cn } from '@/lib/utils';

/*
 * The consent screen of the partner agreement: who is contracting, the four binding obligations, the three full documents
 * and the electronic acceptance. Used on the activation screen and /dealer/terms, so both ask in the same words.
 */
export function LegalConsent({
  firm,
  partnerId,
  accepted,
  onAcceptedChange,
  returnLabel,
  headingRef,
  children,
}: {
  firm: string;
  partnerId: string;
  accepted: boolean;
  onAcceptedChange: (accepted: boolean) => void;
  /** What closing a document goes back to. */
  returnLabel: string;
  headingRef?: React.Ref<HTMLHeadingElement>;
  /** The button (and any error) under the tick. */
  children: React.ReactNode;
}) {
  const [reading, setReading] = useState<LegalSlug | null>(null);
  // Team logins are "DL1001-S1": they accept as users of the firm, not on its behalf.
  const wording = acceptanceWording(/-S\d+$/.test(partnerId));
  const [first, second, third] = wording.names;
  const party: [string, string][] = [
    ['Firm name', firm],
    ['Partner ID', partnerId],
    ['Agreement version', LEGAL_VERSION],
  ];

  return (
    <>
      <div className="overflow-hidden rounded-card border border-line bg-surface shadow-contact">
        <header className="px-5 pt-7 pb-5 sm:px-8">
          <p className="micro text-muted">INDFURN · Partner legal agreement</p>
          <h1 ref={headingRef} tabIndex={-1} className="mt-2.5 font-display text-[30px] leading-[1.15] font-semibold text-balance focus:outline-none sm:text-[34px]">
            Review &amp; Accept Partner Agreement
          </h1>
        </header>

        <section aria-labelledby="party-h" className="border-y border-line bg-paper/60 px-5 py-4 sm:px-8">
          <h2 id="party-h" className="micro text-muted">
            Contracting party
          </h2>
          <dl className="mt-2.5 grid gap-x-6 gap-y-2.5 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
            {party.map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-4 sm:flex-col sm:justify-start sm:gap-0.5">
                <dt className="shrink-0 text-xs text-muted">{label}</dt>
                <dd className="min-w-0 text-right text-sm font-semibold break-words tabular-nums sm:text-left">{value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section aria-labelledby="summary-h" className="px-5 pt-5 sm:px-8">
          <h2 id="summary-h" className="text-sm font-bold">
            Summary of binding obligations
          </h2>
          <ol className="mt-1 divide-y divide-line">
            {LEGAL_SUMMARY.map((point) => (
              <li key={point.numeral} className="grid grid-cols-[2.25rem_minmax(0,1fr)] py-4">
                <span className="font-display text-lg leading-6 font-semibold text-gold-ink">{point.numeral}.</span>
                <div className="max-w-[62ch]">
                  <h3 className="text-sm leading-6 font-bold">{point.title}</h3>
                  <p className="mt-1 text-sm leading-[1.7] text-ink-2">{point.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="documents-h" className="border-t border-line px-5 pt-5 pb-2 sm:px-8">
          <h2 id="documents-h" className="text-sm font-bold">
            Full legal documents
          </h2>
          <LegalDocumentList onOpen={setReading} />
        </section>

        <div className="flex flex-col gap-3 border-t border-line bg-paper/60 p-5 sm:px-8 sm:py-6">
          {/* The whole row is the target, and its edge says it is ticked. */}
          <label className={cn('press flex min-h-14 cursor-pointer items-start gap-3 rounded-field border bg-surface p-3.5 text-sm leading-[1.65] text-pretty', accepted ? 'border-primary' : 'border-field')}>
            <input type="checkbox" name="accept" checked={accepted} onChange={(e) => onAcceptedChange(e.target.checked)} aria-describedby="acceptance-record" className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" />
            <span>
              {wording.before}
              <strong className="font-semibold">{first}</strong>, the <strong className="font-semibold">{second}</strong>, and the <strong className="font-semibold">{third}</strong>
              {wording.after}
            </span>
          </label>
          <p id="acceptance-record" className="text-[13px] leading-relaxed text-muted">
            {ACCEPTANCE_RECORD_NOTE}
          </p>
          {children}
        </div>
      </div>
      <LegalReader slug={reading} onSelect={setReading} onClose={() => setReading(null)} returnLabel={returnLabel} />
    </>
  );
}
