'use client';

import { useActionState, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { LegalConsent } from '@/components/dealer/terms-agreement';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { acceptDealerTerms, type TermsState } from '../actions';

export function AcceptTerms({ firm, partnerId, documentHash }: { firm: string; partnerId: string; documentHash: string }) {
  const [state, action, busy] = useActionState<TermsState, FormData>(acceptDealerTerms, {});
  const [accepted, setAccepted] = useState(false);
  return (
    <form action={action}>
      <input type="hidden" name="documentHash" value={documentHash} />
      <LegalConsent firm={firm} partnerId={partnerId} accepted={accepted} onAcceptedChange={setAccepted} returnLabel="Return to agreement">
        {state.error ? <Alert tone="error">{state.error}</Alert> : null}
        <Button type="submit" size="lg" disabled={busy || !accepted}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Accept &amp; continue
        </Button>
      </LegalConsent>
    </form>
  );
}
