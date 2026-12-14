import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { LegalContents } from '@/components/dealer/legal-contents';
import { LegalDocumentBody, LegalTabs, legalSectionId } from '@/components/dealer/legal-document-view';
import { LegalToolbar } from '@/components/dealer/legal-toolbar';
import { legalDocument } from '@/lib/dealer/legal-documents';

/*
 * /dealer/legal/terms, /nda and /privacy: contract text only, open before and after sign-in (middleware). It reads no
 * session and no database, and must stay that way. Outside (dealer-app) on purpose: that shell blocks printing.
 */

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ from?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const doc = legalDocument((await params).slug);
  return { title: doc?.short ?? 'Legal' };
}

export default async function DealerLegalPage({ params, searchParams }: Props) {
  const doc = legalDocument((await params).slug);
  if (!doc) notFound();
  const { from } = await searchParams;
  const origin = from === 'terms' || from === 'account' ? from : undefined;
  const items = doc.sections.map((s, i) => ({ id: legalSectionId('', i), title: s.title }));

  return (
    <div className="legal-print min-h-dvh bg-surface">
      <LegalToolbar backHref={origin ? `/dealer/${origin}` : '/dealer'} />
      <main className="mx-auto w-full max-w-3xl px-4 pt-3 pb-16 sm:px-6 lg:grid lg:max-w-6xl lg:grid-cols-[15rem_minmax(0,48rem)] lg:items-start lg:justify-center lg:gap-12 lg:pt-6 print:block print:max-w-none print:p-0">
        <aside className="hidden self-stretch lg:block print:hidden">
          <LegalContents variant="rail" items={items} />
        </aside>
        <div className="min-w-0">
          <LegalTabs current={doc.slug} from={origin} />
          <LegalDocumentBody
            doc={doc}
            contents={
              <div className="lg:hidden">
                <LegalContents variant="menu" items={items} />
              </div>
            }
          />
          <LegalTabs current={doc.slug} from={origin} className="mt-6 border-t" />
        </div>
      </main>
    </div>
  );
}
