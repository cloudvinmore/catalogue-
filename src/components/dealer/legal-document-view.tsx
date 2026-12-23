import { LEGAL_ENTITY, LEGAL_VERSION, PARTNER_AGREEMENT } from '@/lib/dealer/legal-documents';

/*
 * The Partner Agreement set as a printed contract: masthead, control block, three parts of numbered clauses. The same
 * body is used by the full page (/dealer/legal/agreement) and by the reader over the consent screen. The `print:` sizes
 * keep the paper copy to a few pages.
 */

const { title, documentId, control, preamble, parts } = PARTNER_AGREEMENT;

/** "Jump to part" entries. `prefix` keeps the reader's anchors apart from the page's. */
export const agreementContents = (prefix = '') => parts.map((p) => ({ id: `${prefix}${p.id}`, numeral: p.numeral, title: p.title }));

export function AgreementBody({
  heading: Title = 'h1',
  idPrefix = '',
  contents,
}: {
  heading?: 'h1' | 'h2';
  idPrefix?: string;
  /** "Jump to part", placed after the control block. */
  contents?: React.ReactNode;
}) {
  const PartTitle = Title === 'h1' ? 'h2' : 'h3';
  return (
    <article className="text-ink print:text-[10pt]">
      <header className="pt-6 print:pt-0">
        <p className="micro text-muted">INDFURN · Legal &amp; compliance</p>
        <Title className="mt-3 font-display text-[28px] leading-[1.1] text-balance sm:text-[40px] print:mt-1.5 print:text-[20pt]">{title}</Title>
        <dl className="mt-6 border-y border-line-strong print:mt-3">
          {control.map(([label, value]) => (
            <div key={label} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 border-t border-line py-2.5 first:border-t-0 sm:grid-cols-[12rem_minmax(0,1fr)] print:py-0.5">
              <dt className="text-[13px] leading-6 text-muted print:text-[9pt] print:leading-normal">{label}</dt>
              <dd className="text-[13px] leading-6 font-semibold break-words tabular-nums print:text-[9pt] print:leading-normal">{value}</dd>
            </div>
          ))}
        </dl>
      </header>

      {contents}

      <div className="mt-6 flex flex-col gap-4 print:mt-3 print:gap-1.5">
        {preamble.map((p) => (
          <p key={p} className="max-w-[68ch] text-[15px] leading-[1.75] text-ink-2 print:max-w-none print:text-[10pt] print:leading-[1.45]">
            {p}
          </p>
        ))}
      </div>

      {parts.map((part, i) => (
        <section key={part.id} aria-labelledby={`${idPrefix}${part.id}`} className="mt-10 border-t border-line-strong pt-6 print:mt-5 print:pt-3">
          {/* The id is what #part-2 and "Jump to part" land on; focusable so the reader can be moved there. */}
          <PartTitle
            id={`${idPrefix}${part.id}`}
            tabIndex={-1}
            className="scroll-mt-24 font-display text-[26px] leading-[1.1] text-balance focus:outline-none print:break-inside-avoid print:break-after-avoid print:font-sans print:text-[14pt] print:font-bold"
          >
            <span className="micro mb-2 block font-sans text-muted print:mb-0.5">Part {part.numeral}</span>
            {part.title}
          </PartTitle>
          {part.notice ? (
            // The one left rule in the document: a legal warning, never red.
            <div role="note" className="mt-5 border-l-2 border-line-strong bg-tint/60 px-4 py-3 print:mt-2 print:break-inside-avoid print:py-1.5">
              <p className="text-sm font-bold text-ink print:text-[10pt]">{part.notice.title}</p>
              <p className="mt-1 max-w-[68ch] text-sm leading-[1.7] text-ink-2 print:max-w-none print:text-[10pt] print:leading-[1.45]">{part.notice.text}</p>
            </div>
          ) : null}
          <ol className="mt-4 flex flex-col gap-4 print:mt-2 print:gap-1.5">
            {part.clauses.map((clause, j) => (
              <li key={clause.title} className="grid grid-cols-[2.25rem_minmax(0,1fr)] text-[15px] leading-[1.75] print:text-[10pt] print:leading-[1.45]">
                <span className="font-semibold text-muted tabular-nums">
                  {i + 1}.{j + 1}
                </span>
                <div className="max-w-[68ch] text-ink-2 print:max-w-none">
                  <p>
                    <strong className="font-semibold text-ink">{clause.title}. </strong>
                    {clause.text}
                  </p>
                  {clause.items ? (
                    <ol className="mt-2 flex flex-col gap-1.5 print:mt-0.5 print:gap-0">
                      {clause.items.map((item, k) => (
                        <li key={item} className="grid grid-cols-[1.75rem_minmax(0,1fr)] print:break-inside-avoid">
                          <span className="tabular-nums">({String.fromCharCode(97 + k)})</span>
                          <span>{item}</span>
                        </li>
                      ))}
                    </ol>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        </section>
      ))}

      <p className="mt-10 border-t border-line-strong pt-4 text-[13px] text-muted tabular-nums print:mt-4 print:pt-2 print:text-[8.5pt]">
        End of agreement. {documentId}, version {LEGAL_VERSION}, {LEGAL_ENTITY.registeredName}.
      </p>
    </article>
  );
}
