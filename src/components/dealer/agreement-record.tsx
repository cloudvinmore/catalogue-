import { AgreementLink } from '@/components/dealer/agreement-link';
import { LEGAL_VERSION } from '@/lib/dealer/legal-documents';

const stamp = new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

/** The accepted agreement as a record (/dealer/terms and /dealer/account), with the agreement itself to read or print. */
export function AgreementRecord({ firm, partnerId, acceptedAt, from }: { firm: string; partnerId: string; acceptedAt: string | null; from: 'terms' | 'account' }) {
  const rows: [string, string][] = [
    ['Agreement version', LEGAL_VERSION],
    ['Accepted', acceptedAt ? `${stamp.format(new Date(acceptedAt))}\u00A0IST` : 'Date not recorded'],
    ['Partner ID', partnerId],
    ['Firm name', firm],
  ];
  return (
    <section aria-labelledby="agreement-h" className="overflow-hidden rounded-card border border-line bg-surface shadow-contact">
      <h2 id="agreement-h" className="px-5 pt-5 font-display text-[22px] leading-tight font-semibold text-balance">
        Executed Electronic Agreement Record
      </h2>
      <dl className="mt-3 divide-y divide-line border-y border-line bg-paper/60 px-5">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
            <dt className="shrink-0 text-sm text-muted">{label}</dt>
            <dd className="min-w-0 text-right text-sm font-semibold break-words tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <AgreementLink label="Partner Agreement" detail="Read, print or save as PDF" from={from} className="px-5" />
    </section>
  );
}
