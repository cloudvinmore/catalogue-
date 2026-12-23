import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { z } from 'zod';
import { PageBackLink } from '@/components/page-back-link';
import { VISIT_CHANNELS } from '@/lib/customer-shared';
import { requirePermission } from '@/lib/auth/session';
import { listSalesExecutives } from '@/lib/customers';
import { isGstLookupOff, isGstMockMode } from '@/lib/gst/adapter';
import { safeNextPath } from '@/lib/utils';
import { OnboardingForm } from './onboarding-form';

export const metadata: Metadata = { title: 'Add customer' };

export default async function NewCustomerPage({ searchParams }: { searchParams: Promise<{ next?: string; quick?: string; channel?: string }> }) {
  const profile = await requirePermission('manage_customers');
  const [executives, sp] = await Promise.all([listSalesExecutives(), searchParams]);
  const next = safeNextPath(sp.next, '');
  const quick = sp.quick === '1';
  const channel = z.enum(VISIT_CHANNELS).catch(quick ? 'EXPO' : 'SHOWROOM').parse(sp.channel);
  const quickHref = next ? `/customers/new?quick=1&next=${encodeURIComponent(next)}` : '/customers/new?quick=1';
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6 pb-24 lg:pb-10">
      <div>
        <PageBackLink href="/customers" label="Customers" />
        <div className="flex items-center justify-between gap-3">
          <h1 className="page-title">{quick ? 'Quick entry' : 'Add customer'}</h1>
          <Link href={quick ? (next ? `/customers/new?next=${encodeURIComponent(next)}` : '/customers/new') : quickHref} className="-mr-2 inline-flex min-h-11 shrink-0 items-center rounded-full px-2 text-sm font-semibold text-ink underline underline-offset-4">
            {quick ? 'Full form' : 'Quick entry'}
          </Link>
        </div>
        {quick ? <p className="mt-1.5 text-[15px] text-muted">Name, mobile and type. Complete the profile later.</p> : null}
      </div>
      <OnboardingForm key={quick ? `quick-${channel}` : 'full'} quick={quick} channel={channel} userId={profile.id} executives={executives} mockMode={isGstMockMode() && !isGstLookupOff()} gstOff={isGstLookupOff()} next={next || undefined} />
    </div>
  );
}
