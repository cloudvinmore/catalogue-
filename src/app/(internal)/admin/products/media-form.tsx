'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/form';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import type { ActionResult } from '@/lib/utils';
import { useBusyLabel } from '@/lib/use-slow-status';
import { confirmProductMedia, discardUploads, resubmitProductDraft, saveProductMedia } from './actions';
import { DetailsFields, type Details } from './details-fields';
import { VariantImages } from './variant-images';

export type MediaVariant = { id: string; variant_sku: string; color_name: string; color_hex: string | null; images: string[]; is_hero: boolean; is_active?: boolean };

/** `confirm`: a manager has priced it, photos put it live. `resubmit`: it was sent back. `edit`: anything else. */
export type MediaMode = 'edit' | 'confirm' | 'resubmit';

const NEXT_STEP: Record<Exclude<MediaMode, 'edit'>, { label: string; run: (id: string) => Promise<ActionResult>; done: string }> = {
  confirm: { label: 'Save & Publish to Catalogue', run: confirmProductMedia, done: 'Live in Catalogue!' },
  resubmit: { label: 'Resubmit for pricing', run: resubmitProductDraft, done: 'Sent to pricing again' },
};

/**
 * The price-free editor (Graphics, and anyone opening a product that is waiting for photos): photos, main colour, name, brand,
 * categories, description and specifications. It never receives a price, and saves through database functions that can change
 * nothing else.
 */
export function MediaForm({
  productId,
  skuCode,
  initial,
  variants,
  signedUrls,
  categorySuggestions,
  mode = 'edit',
  backHref = '/admin/products',
}: {
  productId: string;
  skuCode: string;
  initial: Details;
  variants: MediaVariant[];
  signedUrls: Record<string, string>;
  categorySuggestions: string[];
  mode?: MediaMode;
  backHref?: string;
}) {
  const router = useRouter();
  const [saving, startSave] = useTransition();
  const [details, setDetails] = useState<Details>(initial);
  const [images, setImages] = useState(() => Object.fromEntries(variants.map((v) => [v.id, v.images])));
  const [hero, setHero] = useState(() => variants.find((v) => v.is_hero)?.id ?? '');
  const [watermark, setWatermark] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const uploaded = useRef<string[]>([]);
  const saveLabel = useBusyLabel(saving, 'Saving…', mode === 'edit' ? 'Save photos and details' : 'Save for later');
  const next = mode === 'edit' ? null : NEXT_STEP[mode];
  const hasPhoto = variants.some((v) => (v.is_active ?? true) && (images[v.id]?.length ?? 0) > 0);

  const touched = () => setSaved(false);

  /** Saves first; with `then`, the product moves on only after everything on this screen is stored. */
  function save(then: typeof next) {
    setError(null);
    setSaved(false);
    startSave(async () => {
      try {
        const res = await saveProductMedia({
          id: productId,
          ...details,
          variants: variants.map((v) => ({ id: v.id, images: images[v.id] ?? [], is_hero: v.id === hero })),
        });
        if (!res.ok) return setError(res.error);
        uploaded.current = [];
        if (then) {
          const moved = await then.run(productId);
          if (!moved.ok) return setError(moved.error);
          showFlash(then.done);
          refreshPendingCounts();
          // Published: this page now renders the "Live in Catalogue!" panel with the link to the product.
          if (mode === 'confirm') {
            router.refresh();
            window.scrollTo({ top: 0 });
          } else {
            router.push('/pending');
          }
          return;
        }
        setSaved(true);
        router.refresh();
      } catch {
        setError('That did not save. Check the connection and try again.');
      }
    });
  }

  async function cancel() {
    if (uploaded.current.length) await discardUploads(uploaded.current);
    router.push(backHref);
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save(next);
      }}
      className="flex flex-col gap-4 pb-28 lg:pb-20"
      noValidate
    >
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>Colours and photos</CardTitle>
          <Checkbox label="Stamp brand and SKU on new photos" checked={watermark} onChange={(e) => setWatermark(e.target.checked)} />
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {variants.length === 0 ? <Alert>This product has no colours yet. Ask the manager to add one.</Alert> : null}
          {variants.map((v) => (
            <fieldset key={v.id} className="min-w-0 rounded-card border border-line p-3">
              <legend className="flex max-w-full items-center gap-2 px-1 text-sm font-semibold">
                <span className="size-3.5 shrink-0 rounded-full border border-line" style={{ background: v.color_hex || 'var(--tint)' }} />
                {v.color_name}
                <span className="truncate font-normal text-muted">{v.variant_sku}</span>
                {v.is_active === false ? <span className="rounded-full bg-tint px-2 py-0.5 text-xs font-medium text-muted">Hidden colour</span> : null}
              </legend>
              <VariantImages
                paths={images[v.id] ?? []}
                onChange={(list) => {
                  touched();
                  setImages((all) => ({ ...all, [v.id]: list }));
                }}
                signedUrls={signedUrls}
                skuCode={skuCode}
                variantSku={v.variant_sku}
                watermarkText={watermark ? `${formatBrandLabel(details.brand)} · ${skuCode}` : null}
                onUploaded={(p) => uploaded.current.push(p)}
              />
              <label className="mt-3 inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="hero"
                  checked={hero === v.id}
                  onChange={() => {
                    touched();
                    setHero(v.id);
                  }}
                  className="size-4 accent-[var(--accent-strong)]"
                />
                Main colour (card photo)
              </label>
            </fieldset>
          ))}
        </CardContent>
      </Card>

      <DetailsFields
        value={details}
        categorySuggestions={categorySuggestions}
        onChange={(patch) => {
          touched();
          setDetails((d) => ({ ...d, ...patch }));
        }}
      />

      {error ? <Alert tone="error">{error}</Alert> : null}

      <div className="fixed inset-x-3 bottom-[calc(5.75rem+env(safe-area-inset-bottom))] z-30 rounded-panel border border-line/80 bg-surface/90 shadow-float backdrop-blur-xl lg:inset-x-auto lg:right-6 lg:bottom-28 lg:left-6">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-2 px-3 py-2.5 lg:px-4">
          <Button type="submit" disabled={saving || (!!next && !hasPhoto)}>
            {next ? next.label : saveLabel}
          </Button>
          {next ? (
            <Button variant="outline" onClick={() => save(null)} disabled={saving}>
              {saveLabel}
            </Button>
          ) : null}
          <Button variant="ghost" onClick={cancel} disabled={saving}>
            Cancel
          </Button>
          <div className="w-full text-sm empty:hidden" aria-live="polite">
            {error ? (
              <span className="text-danger">Not saved. See the note above.</span>
            ) : saved ? (
              <span role="status" className="text-ok">
                Saved.
              </span>
            ) : next && !hasPhoto ? (
              <span className="text-muted">Add at least one photo first.</span>
            ) : null}
          </div>
        </div>
      </div>
    </form>
  );
}
