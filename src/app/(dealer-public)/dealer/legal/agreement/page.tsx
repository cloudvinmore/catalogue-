import type { Metadata } from 'next';
import { LegalContents } from '@/components/dealer/legal-contents';
import { AgreementBody, agreementContents } from '@/components/dealer/legal-document-view';
import { LegalToolbar } from '@/components/dealer/legal-toolbar';

/*
 * /dealer/legal/agreement: contract text only, open before and after sign-in (middleware). It reads no session and no
 * database, and must stay that way. Outside (dealer-app) on purpose: that shell blocks printing. The older /terms, /nda
 * and /privacy addresses redirect to #part-1 to #part-3 (next.config.ts).
 */

export const metadata: Metadata = { title: 'Partner Agreement' };

export default async function DealerAgreementPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await searchParams;
  const origin = from === 'terms' || from === 'account' ? from : undefined;
  const items = agreementContents();

  return (
    <div className="legal-print min-h-dvh bg-surface">
      <LegalToolbar backHref={origin ? `/dealer/${origin}` : '/dealer'} />
      <main className="mx-auto w-full max-w-3xl px-4 pt-3 pb-16 sm:px-6 lg:grid lg:max-w-6xl lg:grid-cols-[15rem_minmax(0,48rem)] lg:items-start lg:justify-center lg:gap-12 lg:pt-6 print:block print:max-w-none print:p-0">
        <aside className="hidden self-stretch lg:block print:hidden">
          <LegalContents variant="rail" items={items} />
        </aside>
        <div className="min-w-0">
          <AgreementBody
            contents={
              <div className="lg:hidden">
                <LegalContents variant="menu" items={items} />
              </div>
            }
          />
        </div>
      </main>
    </div>
  );
}
