'use client';

import { useState, useTransition } from 'react';
import { Loader2 } from 'lucide-react';
import { AccessImpactBar, DealerCatalogueAccessPicker, useCatalogueIndex } from '@/components/dealer/catalogue-access-picker';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { SkeletonChips, SkeletonRows } from '@/components/ui/skeleton';
import {
  accessFromRecord,
  isLockedPrice,
  priceVisible,
  sameAccess,
  toRpcPayload,
  visibleSet,
  type AccessDraft,
  type CatalogueAccess,
} from '@/lib/dealer/catalogue-access';
import type { DealerRecord } from '@/lib/dealer/shared';
import { setDealerCatalogueAccess } from './actions';
import { OFFLINE } from './dealer-format';

function resetDraftFilters(current: AccessDraft, can: { mrp: boolean; dp: boolean }): AccessDraft {
  const locked = isLockedPrice(current.price) || (current.price !== null && !priceVisible(current.price, can));
  return {
    brands: current.brands,
    categories: null,
    mode: 'EXCLUDE',
    hidden_product_ids: [],
    allowed_product_ids: [],
    hidden_variant_ids: [],
    price: locked ? current.price : null,
  };
}

/**
 * Stacked sibling dialog over Manage (`dealer-manage.tsx`) for editing a firm's brands, categories, price limit, models and
 * colours after approval (migration 055).
 */
export function CatalogueAccessDialog({
  open,
  dealer,
  onClose,
  onDone,
}: {
  open: boolean;
  dealer: DealerRecord;
  onClose: () => void;
  onDone: (next: { allowed_brands: AccessDraft['brands']; catalogue_access: CatalogueAccess }) => void;
}) {
  const [stored] = useState<AccessDraft>(() => accessFromRecord(dealer));
  const [draft, setDraft] = useState<AccessDraft>(() => accessFromRecord(dealer));
  const [priceError, setPriceError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const { index, loading, error: indexError, reload } = useCatalogueIndex({ enabled: open });

  const zeroVisible = index ? visibleSet(index, draft).products.size === 0 : false;
  const unchanged = sameAccess(draft, stored);
  const canSave = Boolean(index) && !busy && !zeroVisible && !priceError && !unchanged;

  function save() {
    if (!index || zeroVisible || priceError) return;
    setError(null);
    start(async () => {
      const payload = toRpcPayload(draft, stored);
      const res = await setDealerCatalogueAccess(dealer.id, payload).catch(() => OFFLINE);
      if (res.ok) {
        onDone({
          allowed_brands: draft.brands,
          catalogue_access: {
            categories: draft.categories,
            mode: draft.mode,
            hidden_product_ids: draft.hidden_product_ids,
            allowed_product_ids: draft.allowed_product_ids,
            hidden_variant_ids: draft.hidden_variant_ids,
            price: draft.price,
            updated_at: new Date().toISOString(),
          },
        });
      } else {
        setError(res.error);
      }
    });
  }

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title="Catalogue access"
      note={`${dealer.firm} (${dealer.dealer_code})`}
      size="xl"
      mobileFullScreen
      busy={busy}
      focusSelector={null}
      footer={
        <div className="flex flex-col gap-2">
          {index ? <AccessImpactBar index={index} draft={draft} onReset={() => setDraft((d) => resetDraftFilters(d, index.can))} /> : null}
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <DialogActions>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={save} disabled={!canSave}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Save access
            </Button>
          </DialogActions>
        </div>
      }
    >
      {indexError ? (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-card border border-line bg-tint/50 p-4">
          <p className="text-sm text-ink-2">{indexError}</p>
          <Button variant="outline" size="sm" className="hit-44" onClick={reload}>
            Try again
          </Button>
        </div>
      ) : !index || loading ? (
        <div className="flex flex-col gap-4">
          <SkeletonChips count={3} />
          <SkeletonRows count={5} thumb label="Loading catalogue products" />
        </div>
      ) : (
        <DealerCatalogueAccessPicker index={index} draft={draft} onChange={setDraft} onPriceErrorChange={setPriceError} />
      )}
    </FloatingDialog>
  );
}
