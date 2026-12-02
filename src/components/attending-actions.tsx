'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { endCustomerSession } from '@/app/(internal)/customers/actions';

/** Ends the active customer visit and refreshes the current page so the directory or full order list becomes accessible. */
export function EndCustomerVisitButton({ label = 'End / Switch Customer' }: { label?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={pending}
      onClick={() =>
        start(async () => {
          await endCustomerSession();
          router.refresh();
        })
      }
      className="text-muted hover:text-danger"
    >
      {pending ? <Loader2 className="animate-spin" /> : null}
      {label}
    </Button>
  );
}
