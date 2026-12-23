'use client';

import { useState } from 'react';
import { EndVisitSheet } from '@/components/end-visit-sheet';
import { Button } from '@/components/ui/button';

/** Finishes with the attended customer (outcome and follow-up in one dialog) and refreshes the current page. */
export function EndCustomerVisitButton({ label = 'Finish & follow-up', customerName }: { label?: string; customerName?: string | null }) {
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
