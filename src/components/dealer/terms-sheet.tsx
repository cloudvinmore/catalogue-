import { TermsClauses, TermsHeader } from '@/components/dealer/terms-agreement';

/** The agreement as one sheet that scrolls with the page (/dealer/terms), with what closes it underneath. */
export function TermsSheet({ firm, partnerId, children }: { firm: string; partnerId: string; children: React.ReactNode }) {
  return (
    <article className="overflow-hidden rounded-card border border-line bg-surface shadow-contact">
      <TermsHeader firm={firm} partnerId={partnerId} />
      <TermsClauses />
      <footer className="border-t border-line bg-paper/60 p-4 sm:px-8 sm:py-5">{children}</footer>
    </article>
  );
}
