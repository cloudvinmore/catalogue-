'use client';

import { useActionState, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { TermsAcceptRow } from '@/components/dealer/terms-agreement';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { acceptDealerTerms, type TermsState } from '../actions';

export function AcceptTerms() {
  const [state, action, busy] = useActionState<TermsState, FormData>(acceptDealerTerms, {});
  const [accepted, setAccepted] = useState(false);
  return (
    <form action={action} className="flex flex-col gap-3">
      <TermsAcceptRow checked={accepted} onChange={setAccepted} />
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      <Button type="submit" size="lg" disabled={busy || !accepted}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Agree &amp; Continue
      </Button>
    </form>
  );
}
