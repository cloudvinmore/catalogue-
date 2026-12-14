import type { Metadata } from 'next';
import { Check } from 'lucide-react';
import { requireDealer } from '@/lib/auth/session';
import { getDealerContext } from '@/lib/dealer/context';
import { DEALER_TERMS_VERSION } from '@/lib/dealer/shared';
import { TermsSheet } from '@/components/dealer/terms-sheet';
import { AcceptTerms } from './accept-terms';

export const metadata: Metadata = { title: 'Partner agreement' };

const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: 'Asia/Kolkata' });

export default async function DealerTermsPage() {
  await requireDealer();
  const context = await getDealerContext();
  if (!context) return null;
  const { me, org } = context;
  const accepted = me.terms_version === DEALER_TERMS_VERSION;

  return (
    <div className="mx-auto w-full max-w-2xl">
      <TermsSheet firm={org.firm} partnerId={me.code}>
        {accepted ? (
          <p className="flex items-start justify-center gap-2 text-sm text-ink-2">
            <Check className="mt-0.5 size-4 shrink-0 text-ok" strokeWidth={2.5} aria-hidden />
            You accepted this version{me.terms_accepted_at ? ` on ${date.format(new Date(me.terms_accepted_at))}` : ''}.
          </p>
        ) : (
          <AcceptTerms />
        )}
      </TermsSheet>
    </div>
  );
}
