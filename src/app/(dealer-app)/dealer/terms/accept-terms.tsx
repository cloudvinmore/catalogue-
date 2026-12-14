'use client';

import { useActionState, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { LegalConsent } from '@/components/dealer/terms-agreement';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { acceptDealerTerms, type TermsState } from '../actions';

export function AcceptTerms({ firm, partnerId }: { firm: string; partnerId: string }) {
  const [state, action, busy] = useActionState<TermsState, FormData>(acceptDealerTerms, {});
  const [accepted, setAccepted] = useState(false);
  return (
    <form action={action}>
      <LegalConsent firm={firm} partnerId={partnerId} accepted={accepted} onAcceptedChange={setAccepted} returnLabel="Return to agreement">
        {state.error ? <Alert tone="error">{state.error}</Alert> : null}
        <Button type="submit" size="lg" disabled={busy || !accepted}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Accept &amp; Continue
        </Button>
      </LegalConsent>
    </form>
  );
}
