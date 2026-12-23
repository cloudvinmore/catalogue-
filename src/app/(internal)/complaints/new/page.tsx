import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { Store } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { buttonVariants } from '@/components/ui/button';
import { PageBackLink } from '@/components/page-back-link';
import { requirePermission } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { RegisterForm, type FirmOption } from './register-form';

export const metadata: Metadata = { title: 'New complaint' };
export const dynamic = 'force-dynamic';

export default async function RegisterComplaintPage() {
  await requirePermission('manage_customers');
  // Only the firms this person may work: their own dealers, or every active firm for an approver.
  const { data, error } = await (await createClient()).rpc('sales_list_complaint_firms');
  if (error) throw new Error(`The dealers could not be loaded: ${error.message}`);
  const firms = (data ?? []) as FirmOption[];

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-5">
      <header>
        <PageBackLink href="/complaints" label="Complaints" preferHistoryBack />
        <h1 className="page-title">New complaint</h1>
        {firms.length ? <p className="mt-2 text-sm text-pretty text-muted">You register it for the dealer. It also appears in their app.</p> : null}
      </header>
      {firms.length ? (
        <RegisterForm firms={firms} />
      ) : (
        <EmptyState icon={<Store />} title="You have no partner dealers assigned yet" actions={<Link href="/complaints" className={buttonVariants({ variant: 'outline' })}>Back to complaints</Link>}>
          Ask your manager to assign a dealer to you, or to register this complaint.
        </EmptyState>
      )}
    </div>
  );
}
