import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { readSession } from '@/lib/auth/session';
import { getHomeRouteForUser } from '@/lib/auth/permissions';
import { isDealerRole } from '@/lib/auth/roles';
import { normalizeEmployeeCode } from '@/lib/auth/employee';
import { DealerDoor } from '@/components/dealer/door';
import { dealerStep } from '@/lib/dealer/registration';
import { agreementHash } from '@/lib/dealer/legal-record';
import { ActivateFlow } from './activate-flow';

export const metadata: Metadata = { title: 'Activate partner access' };

export default async function DealerActivatePage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { id } = await searchParams;
  const typed = typeof id === 'string' ? normalizeEmployeeCode(id.slice(0, 20)) : '';
  const { profile } = await readSession();
  // Signed in under this very ID: they have just activated here (see ActivateFlow). Anyone else signed in goes home.
  const activated = !!profile && isDealerRole(profile.role) && profile.employee_code === typed;
  if (profile && !activated) redirect(getHomeRouteForUser(profile));

  // Only the registered phone of an approved, not yet activated dealer sees the form; anyone else goes to the door.
  const step = activated ? null : await dealerStep(typed);
  if (step && step.step !== 'activate') redirect('/dealer/login');

  // One tree for both states, so the flow keeps its place when the sign-in re-renders this page.
  return (
    <DealerDoor wide bare eyebrow="Private partner access">
      <ActivateFlow code={step ? step.code : typed} firm={step ? step.firm : ''} documentHash={agreementHash(step ? step.code : typed)} activated={activated} />
    </DealerDoor>
  );
}
