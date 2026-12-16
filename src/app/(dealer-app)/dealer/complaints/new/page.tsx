import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { dealerProductBriefs } from '@/lib/dealer/catalogue';
import { requireDealerReady } from '@/lib/dealer/context';
import { requireDealerComplaintsOpen } from '@/lib/dealer/features';
import { ComplaintForm } from './complaint-form';

export const metadata: Metadata = { title: 'New complaint' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function NewComplaintPage({ searchParams }: { searchParams: Promise<{ product?: string }> }) {
  if (!(await requireDealerReady())) return null;
  await requireDealerComplaintsOpen();
  const { product } = await searchParams;
  // Through the firm's own catalogue view: a product outside it simply is not found.
  const brief = product && UUID.test(product) ? (await dealerProductBriefs([product])).get(product) : undefined;
  const initial = brief && product ? { id: product, name: brief.name, thumbUrl: brief.thumbUrl } : null;

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-5">
      <header className="reveal">
        <PageBackLink href="/dealer/complaints" label="Complaints" />
        <h1 className="page-title">New complaint</h1>
        <p className="mt-2 text-sm text-pretty text-muted">Your INDFURN salesperson inspects it, then the office decides.</p>
      </header>
      <ComplaintForm initialProduct={initial} />
    </div>
  );
}
