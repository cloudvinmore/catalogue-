'use client';

import { useState } from 'react';
import { Store } from 'lucide-react';
import { InviteSheet, type InvitePrefill } from '@/components/dealer/invite-sheet';
import { Button } from '@/components/ui/button';

/** On a B2B customer: start their dealer registration with the details already filled in. */
export function InviteDealer({ prefill }: { prefill: InvitePrefill }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Store aria-hidden /> Invite dealer
      </Button>
      <InviteSheet open={open} onClose={() => setOpen(false)} prefill={prefill} />
    </>
  );
}
