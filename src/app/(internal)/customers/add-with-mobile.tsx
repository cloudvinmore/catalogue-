'use client';

import { useRouter } from 'next/navigation';
import { UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PREFILL_MOBILE_KEY } from '@/lib/customer-shared';

/** "Add new customer" with the number that found nobody. It travels in sessionStorage: a mobile never goes into a URL. */
export function AddWithMobileButton({ mobile, next }: { mobile: string; next?: string }) {
  const router = useRouter();
  return (
    <Button
      type="button"
      onClick={() => {
        sessionStorage.setItem(PREFILL_MOBILE_KEY, mobile);
        router.push(next ? `/customers/new?next=${encodeURIComponent(next)}` : '/customers/new');
      }}
    >
      <UserPlus aria-hidden /> Add new customer
    </Button>
  );
}
