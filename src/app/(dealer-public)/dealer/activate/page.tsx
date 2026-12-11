import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { readSession } from '@/lib/auth/session';
import { getHomeRouteForUser } from '@/lib/auth/permissions';
import { DealerDoor } from '@/components/dealer/door';
import { TermsAgreement } from '@/components/dealer/terms-agreement';
import { dealerStep } from '@/lib/dealer/registration';
import { ActivateForm } from './activate-form';

export const metadata: Metadata = { title: 'Activate dealer access' };

export default async function DealerActivatePage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { id } = await searchParams;
  const { profile } = await readSession();
  if (profile) redirect(getHomeRouteForUser(profile));
  // Only the registered phone of an approved, not yet activated dealer sees this; anyone else goes to the door.
  const step = await dealerStep(typeof id === 'string' ? id.slice(0, 20) : '');
  if (step.step !== 'activate') redirect('/dealer/login');

  return (
    <DealerDoor wide>
      <div className="flex flex-col gap-4">
        <h2 className="font-display text-[28px] leading-tight font-medium text-balance">Accept the agreement and set a password</h2>
        {/* Focusable, so the keyboard can scroll it. */}
        <div tabIndex={0} role="region" aria-label="Agreement text" className="max-h-[min(24rem,52svh)] overflow-y-auto overscroll-contain rounded-card border border-line-strong bg-paper p-4 sm:p-5">
          <TermsAgreement firm={step.firm} dealerId={step.code} headingLevel="h3" />
        </div>
        <ActivateForm code={step.code} />
      </div>
    </DealerDoor>
  );
}
