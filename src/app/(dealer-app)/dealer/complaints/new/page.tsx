import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { requireDealerReady } from '@/lib/dealer/context';
import { createClient } from '@/lib/supabase/server';
import { ComplaintForm } from './complaint-form';

export const metadata: Metadata = { title: 'Register a complaint' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function NewComplaintPage({ searchParams }: { searchParams: Promise<{ product?: string }> }) {
  if (!(await requireDealerReady())) return null;
  const { product } = await searchParams;
  let initial: { id: string; name: string } | null = null;
  if (product && UUID.test(product)) {
    // Through the firm's own catalogue view: a product outside it simply is not found.
    const { data } = await (await createClient()).from('dealer_products').select('id, name').eq('id', product).maybeSingle();
    if (data) initial = { id: data.id as string, name: data.name as string };
  }
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-5">
      <header className="reveal">
        <PageBackLink href="/dealer/complaints" label="Complaints" />
        <h1 className="page-title">Register a complaint</h1>
        <p className="mt-1 text-sm text-pretty text-muted">Your INDFURN salesperson inspects it, then the office decides. You can follow each step here.</p>
      </header>
      <ComplaintForm initialProduct={initial} />
    </div>
  );
}
