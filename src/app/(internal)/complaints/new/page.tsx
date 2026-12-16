import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { requirePermission } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { RegisterForm, type FirmOption } from './register-form';

export const metadata: Metadata = { title: 'Register a complaint' };
export const dynamic = 'force-dynamic';

export default async function RegisterComplaintPage() {
  await requirePermission('manage_customers');
  // Only the firms this person may work: their own dealers, or every active firm for an approver.
  const { data, error } = await (await createClient()).rpc('sales_list_complaint_firms');
  if (error) throw new Error(`The dealers could not be loaded: ${error.message}`);
  const firms = (data ?? []) as FirmOption[];

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-5">
      <header className="reveal">
        <PageBackLink href="/complaints" label="Complaints" preferHistoryBack />
        <h1 className="page-title">Register a complaint</h1>
        <p className="mt-2 text-sm text-pretty text-muted">For a dealer who called or told you in person. They see it in their app like one of their own.</p>
      </header>
      {firms.length ? (
        <RegisterForm firms={firms} />
      ) : (
        <p className="rounded-card border border-line bg-surface p-5 text-sm text-ink-2 shadow-contact">No active dealer is assigned to you. Ask your manager to assign the dealer to you, or to register the complaint.</p>
      )}
    </div>
  );
}
