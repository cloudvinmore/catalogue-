'use client';

import { useActionState, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/form';
import { Alert } from '@/components/ui/card';
import { DEALER_TERMS_ACCEPT } from '@/lib/dealer/shared';
import { acceptDealerTerms, type TermsState } from '../actions';

export function AcceptTerms() {
  const [state, action, busy] = useActionState<TermsState, FormData>(acceptDealerTerms, {});
  const [accepted, setAccepted] = useState(false);
  return (
    <form action={action} className="flex flex-col gap-3">
      <Checkbox name="accept" label={DEALER_TERMS_ACCEPT} required checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="min-h-11 items-start gap-3 text-pretty [&_input]:mt-0.5 [&_input]:shrink-0" />
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      <Button type="submit" size="lg" disabled={busy || !accepted}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Accept and continue
      </Button>
    </form>
  );
}
