import type { Metadata } from 'next';
import { requireDealer } from '@/lib/auth/session';
import { getDealerContext } from '@/lib/dealer/context';
import { DEALER_TERMS_VERSION } from '@/lib/dealer/shared';
import { TermsAgreement } from '@/components/dealer/terms-agreement';
import { Card, CardContent } from '@/components/ui/card';
import { AcceptTerms } from './accept-terms';

export const metadata: Metadata = { title: 'Terms of access' };

const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: 'Asia/Kolkata' });

export default async function DealerTermsPage() {
  await requireDealer();
  const context = await getDealerContext();
  if (!context) return null;
  const { me, org } = context;
  const accepted = me.terms_version === DEALER_TERMS_VERSION;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <Card>
        <CardContent className="sm:p-8">
          <TermsAgreement firm={org.firm} dealerId={me.code} headingLevel="h1" />
        </CardContent>
      </Card>
      {accepted ? (
        <p className="text-sm text-muted">You accepted this version{me.terms_accepted_at ? ` on ${date.format(new Date(me.terms_accepted_at))}` : ''}.</p>
      ) : (
        <Card>
          <CardContent>
            <AcceptTerms />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
