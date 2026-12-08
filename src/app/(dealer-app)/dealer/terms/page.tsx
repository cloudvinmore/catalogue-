import type { Metadata } from 'next';
import { requireDealer } from '@/lib/auth/session';
import { getDealerContext } from '@/lib/dealer/context';
import { DEALER_TERMS_VERSION } from '@/lib/dealer/shared';
import { TermsList } from '@/components/dealer/door';
import { Card, CardContent } from '@/components/ui/card';
import { AcceptTerms } from './accept-terms';

export const metadata: Metadata = { title: 'Terms' };

export default async function DealerTermsPage() {
  await requireDealer();
  const context = await getDealerContext();
  if (!context) return null;
  const accepted = context.me.terms_version === DEALER_TERMS_VERSION;

  return (
    <div className="flex flex-col gap-5">
      <h1 className="page-title reveal">Terms of use</h1>
      <Card>
        <CardContent className="flex flex-col gap-4">
          <TermsList />
          {accepted ? <p className="text-sm text-muted">You have accepted these terms.</p> : <AcceptTerms />}
        </CardContent>
      </Card>
    </div>
  );
}
