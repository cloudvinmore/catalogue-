'use client';

import { useActionState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/form';
import { Alert } from '@/components/ui/card';
import { acceptDealerTerms, type TermsState } from '../actions';

export function AcceptTerms() {
  const [state, action, busy] = useActionState<TermsState, FormData>(acceptDealerTerms, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <Checkbox name="accept" label="I accept these terms" required className="min-h-11" />
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      <Button type="submit" size="lg" disabled={busy}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Accept and continue
      </Button>
    </form>
  );
}
