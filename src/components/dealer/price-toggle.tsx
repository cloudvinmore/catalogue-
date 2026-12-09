'use client';

import { useTransition } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { setDealerPricesHidden } from '@/app/(dealer-app)/dealer/actions';

/**
 * Hide / show prices, for a dealer turning the phone to a customer. The server stops selecting price columns, so the
 * hidden screen holds no price. Render only when this login has a price at all.
 */
export function PriceToggle({ hidden }: { hidden: boolean }) {
  const [pending, start] = useTransition();
  const Icon = pending ? Loader2 : hidden ? Eye : EyeOff;
  return (
    <Button type="button" variant="outline" size="sm" disabled={pending} className="shrink-0" onClick={() => start(() => setDealerPricesHidden(!hidden))}>
      <Icon className={pending ? 'animate-spin' : undefined} aria-hidden />
      {hidden ? 'Show prices' : 'Hide prices'}
    </Button>
  );
}
