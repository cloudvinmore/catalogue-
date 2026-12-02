import type { Metadata } from 'next';
import { requirePermission } from '@/lib/auth/session';
import { listSalesExecutives } from '@/lib/customers';
import { isGstMockMode } from '@/lib/gst/adapter';
import { OnboardingForm } from './onboarding-form';

export const metadata: Metadata = { title: 'New customer visit' };

export default async function NewCustomerPage() {
  const profile = await requirePermission('manage_customers');
  const executives = await listSalesExecutives();
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6 pb-24 lg:pb-10">
      <div>
        <h1 className="page-title">New customer visit</h1>
        <p className="mt-1.5 text-sm text-muted sm:text-[15px]">Takes about a minute. Every visitor is saved, even a walk-in.</p>
      </div>
      <OnboardingForm userId={profile.id} executives={executives} mockMode={isGstMockMode()} />
    </div>
  );
}
