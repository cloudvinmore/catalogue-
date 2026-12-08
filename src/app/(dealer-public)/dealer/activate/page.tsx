import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { readSession } from '@/lib/auth/session';
import { getHomeRouteForUser } from '@/lib/auth/permissions';
import { DealerDoor, TermsList } from '@/components/dealer/door';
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
    <DealerDoor>
      <div className="flex flex-col gap-4">
        <h2 className="font-display text-[28px] leading-tight font-medium text-balance">Accept the terms and set a password</h2>
        <p className="text-sm text-muted">
          Dealer ID <span className="font-semibold text-ink tabular-nums">{step.code}</span>
        </p>
        <TermsList />
        <ActivateForm code={step.code} />
      </div>
    </DealerDoor>
  );
}
