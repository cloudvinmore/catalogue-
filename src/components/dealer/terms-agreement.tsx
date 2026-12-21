'use client';

import { useState } from 'react';
import { AgreementLink } from '@/components/dealer/agreement-link';
import { LegalReader } from '@/components/dealer/legal-reader';
import { ACCEPTANCE_RECORD_NOTE, LEGAL_SUMMARY, LEGAL_VERSION, acceptanceWording, isTeamPartnerId } from '@/lib/dealer/legal-documents';
import { cn } from '@/lib/utils';

/*
 * The consent screen of the partner agreement: who it is for, four plain points, one row that opens the full agreement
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
  /** What closing the agreement goes back to. */
  returnLabel: string;
  headingRef?: React.Ref<HTMLHeadingElement>;
  /** The button (and any error) under the tick. */
  children: React.ReactNode;
}) {
  const [reading, setReading] = useState(false);
  const wording = acceptanceWording(isTeamPartnerId(partnerId));

  return (
    <>
      <div className="overflow-hidden rounded-card border border-line bg-surface shadow-contact">
        <header className="px-5 pt-6 pb-4 sm:px-8 sm:pt-7">
          <p className="micro text-muted">INDFURN · Partner agreement</p>
          <h1 ref={headingRef} tabIndex={-1} className="mt-2 font-display text-[32px] leading-[1.15] font-semibold text-balance focus:outline-none sm:text-[36px]">
            Before you continue
          </h1>
        </header>

        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-y border-line bg-paper/60 px-5 py-3 text-[13px] sm:px-8">
          <p className="min-w-0 break-words text-muted">
            Prepared for <span className="font-semibold text-ink">{firm}</span>
            {'\u00A0·\u00A0'}
            <span className="font-semibold whitespace-nowrap text-ink tabular-nums" translate="no">
              {partnerId}
            </span>
          </p>
          <p className="text-muted tabular-nums">Version {LEGAL_VERSION}</p>
        </div>

        <ul className="divide-y divide-line px-5 sm:px-8">
          {LEGAL_SUMMARY.map((point) => (
            <li key={point.title} className="py-3.5">
              <h2 className="text-sm leading-6 font-bold">{point.title}</h2>
              <p className="mt-0.5 text-sm leading-relaxed text-pretty text-ink-2">{point.text}</p>
              {point.note ? <p className="mt-1 text-[13px] leading-relaxed text-pretty text-muted">{point.note}</p> : null}
            </li>
          ))}
        </ul>

        <div className="border-t border-line px-5 py-3 sm:px-8">
          <AgreementLink
            label="Read full Partner Agreement"
            detail="Terms of access, confidentiality (NDA) & privacy"
            onOpen={() => setReading(true)}
            className="press rounded-field border border-line-strong px-3.5"
          />
        </div>

        <div className="flex flex-col gap-3 border-t border-line bg-paper/60 p-5 sm:px-8 sm:py-6">
          {/* The whole row is the target, and its edge says it is ticked. */}
          <label className={cn('press flex min-h-14 cursor-pointer items-start gap-3 rounded-field border bg-surface p-3.5 text-sm leading-relaxed text-pretty', accepted ? 'border-primary' : 'border-field')}>
            <input type="checkbox" name="accept" checked={accepted} onChange={(e) => onAcceptedChange(e.target.checked)} aria-describedby="acceptance-record" className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" />
            <span className="min-w-0 break-words">
              {wording.before}
              <strong className="font-semibold">{firm}</strong>
              {wording.after}
            </span>
          </label>
          <p id="acceptance-record" className="text-[13px] leading-relaxed text-pretty text-muted">
            {ACCEPTANCE_RECORD_NOTE}
          </p>
          {children}
        </div>
      </div>
      <LegalReader open={reading} onClose={() => setReading(false)} returnLabel={returnLabel} />
    </>
  );
}
