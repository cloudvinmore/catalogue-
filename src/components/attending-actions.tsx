'use client';

import { useState } from 'react';
import { EndVisitSheet } from '@/components/end-visit-sheet';
import { Button } from '@/components/ui/button';

/** Ends the active customer visit (with an optional 1-tap follow-up schedule) and refreshes the current page. */
export function EndCustomerVisitButton({ label = 'Close session', customerName }: { label?: string; customerName?: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="default"
        onClick={() => setOpen(true)}
        className="text-muted hover:text-danger"
      >
        {label}
      </Button>
      <EndVisitSheet open={open} onClose={() => setOpen(false)} customerName={customerName} />
    </>
  );
}
