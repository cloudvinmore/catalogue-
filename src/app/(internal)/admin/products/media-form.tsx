'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/form';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { SPEC_FIELDS } from '@/lib/specs';
import type { ProductMediaInput } from '@/lib/validation/product';
import type { Brand } from '@/lib/types';
import { useBusyLabel } from '@/lib/use-slow-status';
import { discardUploads, saveProductMedia } from './actions';
import { VariantImages } from './variant-images';

export type MediaVariant = { id: string; variant_sku: string; color_name: string; color_hex: string | null; images: string[]; is_hero: boolean };

/**
 * The media-only editor (manage_media without manage_products): photos, main colour, description and specifications.
 * It never receives a price, and saves through the media RPCs, which can change nothing else.
 */
export function MediaForm({
  productId,
  skuCode,
  brand,
  description,
  specs,
  variants,
  signedUrls,
}: {
  productId: string;
  skuCode: string;
  brand: Brand;
  description: string;
  specs: NonNullable<ProductMediaInput['specs']>;
  variants: MediaVariant[];
  signedUrls: Record<string, string>;
}) {
  const router = useRouter();
  const [saving, startSave] = useTransition();
  const [text, setText] = useState(description);
  const [spec, setSpec] = useState(() => ({ ...specs, extra: specs.extra ?? [] }));
  const [images, setImages] = useState(() => Object.fromEntries(variants.map((v) => [v.id, v.images])));
  const [hero, setHero] = useState(() => variants.find((v) => v.is_hero)?.id ?? '');
  const [watermark, setWatermark] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const uploaded = useRef<string[]>([]);
  const saveLabel = useBusyLabel(saving, 'Saving…', 'Save photos and details');

  const touched = () => setSaved(false);
  const setExtra = (extra: NonNullable<typeof spec.extra>) => {
    touched();
    setSpec((s) => ({ ...s, extra }));
  };

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    startSave(async () => {
      const res = await saveProductMedia({
        id: productId,
        description: text,
        specs: spec,
        variants: variants.map((v) => ({ id: v.id, images: images[v.id] ?? [], is_hero: v.id === hero })),
      });
      if (!res.ok) return setError(res.error);
      uploaded.current = [];
      setSaved(true);
      router.refresh();
    });
  }

  async function cancel() {
    if (uploaded.current.length) await discardUploads(uploaded.current);
    router.push('/admin/products');
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4 pb-28 lg:pb-20" noValidate>
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>Colours and photos</CardTitle>
          <Checkbox label="Stamp brand and SKU on new photos" checked={watermark} onChange={(e) => setWatermark(e.target.checked)} />
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {variants.map((v) => (
            <fieldset key={v.id} className="rounded-card border border-line p-3">
              <legend className="flex items-center gap-2 px-1 text-sm font-semibold">
                <span className="size-3.5 rounded-full border border-line" style={{ background: v.color_hex || 'var(--tint)' }} />
                {v.color_name}
                <span className="font-normal text-muted">{v.variant_sku}</span>
              </legend>
              <VariantImages
                paths={images[v.id] ?? []}
                onChange={(next) => {
                  touched();
                  setImages((all) => ({ ...all, [v.id]: next }));
                }}
                signedUrls={signedUrls}
                skuCode={skuCode}
                variantSku={v.variant_sku}
                watermarkText={watermark ? `${formatBrandLabel(brand)} · ${skuCode}` : null}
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

      <Card>
        <CardHeader>
          <CardTitle>Description and specifications</CardTitle>
          <p className="text-sm text-muted">Shown on the product page to all staff, the warehouse included, so never put a price here.</p>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="Description" htmlFor="description" className="sm:col-span-2">
            <Textarea
              id="description"
              rows={4}
              maxLength={4000}
              value={text}
              onChange={(e) => {
                touched();
                setText(e.target.value);
              }}
            />
          </Field>
          {SPEC_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} htmlFor={`spec-${f.key}`}>
              <Input
                id={`spec-${f.key}`}
                placeholder={f.placeholder}
                maxLength={f.max}
                value={spec[f.key] ?? ''}
                onChange={(e) => {
                  touched();
                  setSpec((s) => ({ ...s, [f.key]: e.target.value }));
                }}
              />
            </Field>
          ))}
          <div className="flex flex-col gap-3 sm:col-span-2">
            <p className="text-sm font-medium">
              More details <span className="font-normal text-muted">(optional, e.g. seat height, load capacity)</span>
            </p>
            {(spec.extra ?? []).map((d, i) => (
              <div key={i} className="flex items-end gap-2">
                <Field label="Detail" htmlFor={`extra-key-${i}`} className="min-w-0 flex-1">
                  <Input id={`extra-key-${i}`} maxLength={60} value={d.key} onChange={(e) => setExtra((spec.extra ?? []).map((x, n) => (n === i ? { ...x, key: e.target.value } : x)))} />
                </Field>
                <Field label="Value" htmlFor={`extra-value-${i}`} className="min-w-0 flex-1">
                  <Input id={`extra-value-${i}`} maxLength={300} value={d.value} onChange={(e) => setExtra((spec.extra ?? []).map((x, n) => (n === i ? { ...x, value: e.target.value } : x)))} />
                </Field>
                <Button variant="ghost" size="icon" aria-label={`Remove detail ${i + 1}`} onClick={() => setExtra((spec.extra ?? []).filter((_, n) => n !== i))}>
                  <Trash2 />
                </Button>
              </div>
            ))}
            {(spec.extra ?? []).length < 20 ? (
              <Button variant="outline" size="sm" className="self-start" onClick={() => setExtra([...(spec.extra ?? []), { key: '', value: '' }])}>
                <Plus /> Add detail
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {error ? <Alert tone="error">{error}</Alert> : null}

      <div className="fixed inset-x-3 bottom-[calc(5.75rem+env(safe-area-inset-bottom))] z-30 rounded-panel border border-line/80 bg-surface/90 shadow-float backdrop-blur-xl lg:inset-x-auto lg:right-6 lg:bottom-5 lg:left-[calc(16rem+1.5rem)]">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-2 px-3 py-2.5 lg:px-4">
          <Button type="submit" disabled={saving}>
            {saveLabel}
          </Button>
          <Button variant="outline" onClick={cancel} disabled={saving}>
            Cancel
          </Button>
          <div className="w-full text-sm" aria-live="polite">
            {error ? <span className="text-danger">Not saved. See the note above.</span> : saved ? <span role="status" className="text-ok">Saved. Staff see the change in the catalogue straight away.</span> : null}
          </div>
        </div>
      </div>
    </form>
  );
}
