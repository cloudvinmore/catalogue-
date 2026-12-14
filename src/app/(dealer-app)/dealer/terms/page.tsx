import type { Metadata } from 'next';
import { requireDealer } from '@/lib/auth/session';
import { getDealerContext } from '@/lib/dealer/context';
import { agreementHash } from '@/lib/dealer/legal-record';
import { DEALER_TERMS_VERSION } from '@/lib/dealer/shared';
import { AgreementRecord } from '@/components/dealer/agreement-record';
import { AcceptTerms } from './accept-terms';

export const metadata: Metadata = { title: 'Partner agreement' };

export default async function DealerTermsPage() {
  await requireDealer();
  const context = await getDealerContext();
  if (!context) return null;
  const { me, org } = context;

  return (
    <div className="mx-auto w-full max-w-2xl">
      {me.terms_version === DEALER_TERMS_VERSION ? (
        <div className="flex flex-col gap-5">
          <h1 className="page-title reveal">Partner agreement</h1>
          <AgreementRecord firm={org.firm} partnerId={me.code} acceptedAt={me.terms_accepted_at} from="terms" />
        </div>
      ) : (
        <AcceptTerms firm={org.firm} partnerId={me.code} documentHash={agreementHash(me.code)} />
      )}
    </div>
  );
}
