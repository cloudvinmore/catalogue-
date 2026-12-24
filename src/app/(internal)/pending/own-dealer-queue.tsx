'use client';

import { useId, useState, useTransition } from 'react';
import { CheckCheck, Loader2, Lock } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Checkbox } from '@/components/ui/form';
import { DEALER_BRANDS, PRICE_POLICY_LABEL, type OwnPendingDealer } from '@/lib/dealer/shared';
import type { Brand } from '@/lib/types';
import { RequestFacts } from '@/components/dealer/request-facts';
import { approveOwnDealer } from '../admin/dealers/actions';
import { DealerNotice, firmApproved, type DealerMessage } from '../admin/dealers/staff-approval';
import { OFFLINE_ERROR } from '@/lib/net-action';

/**
 * A salesperson's own waiting registrations (043). They pick the brands and approve; the price option is fixed at MRP
 * and there is no reject, price or firm control here (the database refuses them too).
 */
export function OwnDealerQueue({ dealers }: { dealers: OwnPendingDealer[] }) {
  const [msg, setMsg] = useState<DealerMessage>(null);
  const [approving, setApproving] = useState<{ dealer: OwnPendingDealer; open: boolean; n: number } | null>(null);

  return (
    <div className="flex flex-col gap-4">
      <DealerNotice message={msg} />

      {dealers.length ? (
        <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
          {dealers.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
              <div className="min-w-0 flex-1 basis-56">
                <p className="text-sm font-semibold break-words">{d.firm}</p>
                <p className="text-[13px] break-words text-ink-2">
                  {d.contact_name}
                  {d.mobile ? (
                    <>
                      ,{' '}
                      <a href={`tel:+91${d.mobile}`} className="hit-44 font-semibold text-primary underline underline-offset-4 tabular-nums">
                        {d.mobile}
                      </a>
                    </>
                  ) : null}
                </p>
                <p className="mt-0.5 text-xs break-words text-muted">
                  <span className="tabular-nums" translate="no">
                    {d.dealer_code}
                  </span>
                </p>
                <RequestFacts city={d.city} gstin={d.gstin} address={d.address} brands={d.allowed_brands} />
              </div>
              <Button size="sm" className="hit-44" onClick={() => setApproving((prev) => ({ dealer: d, open: true, n: (prev?.n ?? 0) + 1 }))}>
                Approve
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon={<CheckCheck />} title="No dealer is waiting">
          Registrations from your invites appear here.
        </EmptyState>
      )}

      {approving ? (
        <OwnApproveDialog
          key={approving.n}
          open={approving.open}
          dealer={approving.dealer}
          onClose={() => setApproving({ ...approving, open: false })}
          onDone={() => {
            setMsg(firmApproved(approving.dealer));
            setApproving({ ...approving, open: false });
          }}
        />
      ) : null}
    </div>
  );
}

function OwnApproveDialog({ open, dealer, onClose, onDone }: { open: boolean; dealer: OwnPendingDealer; onClose: () => void; onDone: () => void }) {
  const [brands, setBrands] = useState<Brand[]>(() => [...new Set<Brand>([...dealer.allowed_brands, 'GENERAL'])]);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const formId = useId();

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title="Approve dealer"
      note={`${dealer.firm}, ${dealer.dealer_code}`}
      size="sm"
      busy={busy}
      focusSelector={null}
      footer={
        <div className="flex flex-col gap-2">
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <DialogActions>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" form={formId} disabled={busy || !brands.length}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Approve (MRP only)
            </Button>
          </DialogActions>
        </div>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          start(async () => {
            const res = await approveOwnDealer({ orgId: dealer.id, brands }).catch(() => ({ ok: false as const, error: OFFLINE_ERROR }));
            if (res.ok) onDone();
            else setError(res.error);
          });
        }}
      >
        <fieldset className="flex flex-col">
          <legend className="mb-1 text-[13px] font-semibold text-ink-2">Brands this dealer may see</legend>
          {DEALER_BRANDS.map((b) => (
            <Checkbox
              key={b.value}
              className="min-h-11"
              label={<span translate="no">{b.label}</span>}
              checked={brands.includes(b.value)}
              onChange={(e) => setBrands((list) => (e.target.checked ? [...list, b.value] : list.filter((v) => v !== b.value)))}
            />
          ))}
        </fieldset>
        <div className="flex flex-col gap-1.5">
          <p className="text-[13px] font-semibold text-ink-2">Prices this firm sees</p>
          <p className="flex min-h-11 items-center gap-2 self-start rounded-full border border-line bg-tint px-4 text-sm font-semibold text-ink">
            <Lock className="size-4 shrink-0 text-muted" aria-hidden /> {PRICE_POLICY_LABEL.MRP} · Locked for salesperson
          </p>
          <p className="text-[13px] text-pretty text-muted">Managers or the owner can update this dealer&apos;s pricing later.</p>
        </div>
      </form>
    </FloatingDialog>
  );
}
