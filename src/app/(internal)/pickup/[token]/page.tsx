import type { Metadata } from 'next';
import Link from 'next/link';
import { refuseReturnPickup, requireRole } from '@/lib/auth/session';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { buttonVariants } from '@/components/ui/button';
import { DECISION_LABEL, type ComplaintDecision } from '@/lib/complaints/shared';
import { PICKUP_TOKEN_RE } from '@/lib/qr/payload';
import { createClient } from '@/lib/supabase/server';
import { INTERNAL_ROLES } from '@/lib/types';
import { ConfirmPickup } from './confirm-pickup';
import { TicketNo } from '@/components/complaints/ticket-no';

export const metadata: Metadata = { title: 'Confirm pickup' };
export const dynamic = 'force-dynamic';

type Lookup = { token_no: string; firm: string; decision: ComplaintDecision; item: string | null; status: string; picked_up_at: string | null };

/** Price-free by construction: the lookup returns the complaint number, the firm, the item and the decision, nothing else. */
export default async function PickupTokenPage({ params }: { params: Promise<{ token: string }> }) {
  const [profile, { token }] = await Promise.all([requireRole(INTERNAL_ROLES), params]);
  refuseReturnPickup(profile); // before anything about the complaint is read
  const valid = PICKUP_TOKEN_RE.test(token);
  const info = valid ? (((await (await createClient()).rpc('lookup_complaint_pickup', { p_token: token })).data as Lookup | null) ?? null) : null;
  const ready = info?.status === 'APPROVED' && !info.picked_up_at;

  return (
    <div className="mx-auto flex max-w-md flex-col gap-5">
      <h1 className="page-title">Confirm pickup</h1>
      {!info ? (
        <Card>
          <CardContent className="flex flex-col gap-3 pt-5">
            <p className="text-sm font-semibold">This pickup code is not valid.</p>
            <p className="text-sm text-muted">Ask the dealer to open the complaint and show the pickup QR again.</p>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="tabular-nums"><TicketNo no={info.token_no} /></CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-muted">Dealer</dt>
              <dd className="font-semibold break-words">{info.firm}</dd>
              <dt className="text-muted">Item</dt>
              <dd className="break-words">{info.item ?? 'Not named'}</dd>
              <dt className="text-muted">Collect for</dt>
              <dd>{DECISION_LABEL[info.decision]}</dd>
            </dl>
            {/* always rendered: confirming re-renders this page, which must not replace the "Pickup confirmed" screen */}
            <ConfirmPickup token={token} open={ready} closedNote={info.picked_up_at ? 'This pickup was already confirmed. A code works once.' : 'This code is not active.'} />
          </CardContent>
        </Card>
      )}
      <Link href="/pickup" className={buttonVariants({ variant: 'outline' })}>
        Scan another
      </Link>
    </div>
  );
}
