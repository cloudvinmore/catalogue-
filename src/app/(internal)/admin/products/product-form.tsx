'use client';

import { useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Controller, useFieldArray, useForm, useWatch, type FieldErrors } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Plus, Trash2 } from 'lucide-react';
import { DraftRestoredNote, useFormDraft } from '@/components/draft-keeper';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { focusFirstInvalid } from '@/lib/form-focus';
import { useBusyLabel } from '@/lib/use-slow-status';
import { ChipInput } from '@/components/chip-input';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/form';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { BRANDS } from '@/lib/types';
import { AVAILABILITY_OPTIONS, SPEC_FIELDS } from '@/lib/specs';
import { GST_RATES, emptySpecs, productSchema, type ProductData, type ProductInput } from '@/lib/validation/product';
import type { PublishStatus } from '@/lib/publish';
import { deleteProduct, discardUploads, saveProduct } from './actions';
import { VariantImages } from './variant-images';

const EMPTY: ProductInput = {
  sku_code: '',
  name: '',
  brand: 'WESTLA',
  sub_brand: '',
  categories: [],
  tags: [],
  description: '',
  specs: emptySpecs(),
  manufacturer_info: '',
  dp_price: Number.NaN,
  mrp_price: Number.NaN,
  gst_rate: 18,
  pieces_per_set: 1,
  is_active: true,
  variants: [{ variant_sku: '', color_name: '', color_hex: '#8B5A2B', price_delta: 0, images: [], is_hero: true, is_active: true }],
};

function firstError(errors: FieldErrors): string | undefined {
  for (const value of Object.values(errors)) {
    if (!value) continue;
    if (typeof (value as { message?: unknown }).message === 'string') return (value as { message: string }).message;
    if (typeof value === 'object') {
      const nested = firstError(value as FieldErrors);
      if (nested) return nested;
    }
  }
}

/**
 * Full product editor (prices included, manage_products only). A new product without photos goes to Graphics: it is saved
 * as PENDING_MEDIA, hidden, and goes live when they add one. `status` is the stored state of an existing product.
 */
export function ProductForm({
  initial,
  categorySuggestions,
  signedUrls,
  status,
}: {
  initial?: ProductInput;
  categorySuggestions: string[];
  signedUrls: Record<string, string>;
  status?: PublishStatus;
}) {
  const router = useRouter();
  const [saving, startSave] = useTransition();
  const [serverError, setServerError] = useState<string | null>(null);
  const [saved, setSaved] = useState<PublishStatus | null>(null);
  const intent = useRef<ProductInput['publish_status']>(undefined);
  const [watermark, setWatermark] = useState(false);
  const uploadedThisSession = useRef<string[]>([]);

  const form = useForm<ProductInput, unknown, ProductData>({
    resolver: zodResolver(productSchema),
    defaultValues: initial ?? EMPTY,
    mode: 'onTouched',
  });
  const { register, control, handleSubmit, setValue, getValues, formState } = form;
  const { errors } = formState;
  const variants = useFieldArray({ control, name: 'variants', keyName: 'key' });
  const extraSpecs = useFieldArray({ control, name: 'specs.extra' });
  const [skuCode, brand, isActive] = useWatch({ control, name: ['sku_code', 'brand', 'is_active'] });
  const normalizedSku = (skuCode ?? '').trim().toUpperCase();
  const watched = useWatch({ control, name: 'variants' });
  const hasPhoto = (watched ?? []).some((v) => (v.is_active ?? true) && (v.images?.length ?? 0) > 0);
  const isNew = !initial?.id;
  const waiting = !!status && status !== 'PUBLISHED';
  const saveLabel = useBusyLabel(saving, 'Saving…', waiting ? 'Save, keep waiting' : 'Save product');
  const formRef = useRef<HTMLFormElement>(null);

  // Text fields survive an idle lock for the same editor (2 h, this tab). Never prices, colours or photos.
  const [dName, dSub, dCats, dTags, dDesc, dMaker] = useWatch({ control, name: ['name', 'sub_brand', 'categories', 'tags', 'description', 'manufacturer_info'] });
  const draft = useFormDraft(
    initial?.id ? `/admin/products/${initial.id}` : '/admin/products/new',
    { sku_code: skuCode ?? '', name: dName ?? '', brand: brand ?? '', sub_brand: dSub ?? '', categories: dCats ?? [], tags: dTags ?? [], description: dDesc ?? '', manufacturer_info: dMaker ?? '' },
    (d) => {
      const text = ['sku_code', 'name', 'sub_brand', 'description', 'manufacturer_info'] as const;
      for (const k of text) if (typeof d[k] === 'string') setValue(k, d[k] as string, { shouldDirty: true });
      if (typeof d.brand === 'string' && (BRANDS as readonly string[]).includes(d.brand)) setValue('brand', d.brand as ProductInput['brand'], { shouldDirty: true });
      if (Array.isArray(d.categories)) setValue('categories', d.categories as string[], { shouldDirty: true });
      if (Array.isArray(d.tags)) setValue('tags', d.tags as string[], { shouldDirty: true });
    },
  );
  const [draftNote, setDraftNote] = useState(true);

  const onSubmit = handleSubmit(
    (data) => {
      setServerError(null);
      setSaved(null);
      const publish_status = intent.current;
      startSave(async () => {
        const res = await saveProduct({ ...data, publish_status });
        if (!res.ok) return setServerError(res.error);
        uploadedThisSession.current = [];
        draft.done();
        // A waiting product's switch is off only because it was waiting. The form keeps its first values across a refresh,
        // so without this the next "Save product" would hide the product that has just gone live.
        if (waiting && res.data.status === 'PUBLISHED') {
          setValue('is_active', true);
          showFlash('Live in Catalogue!');
        }
        setSaved(res.data.status);
        refreshPendingCounts();
        // A new product moves to its own page, which would drop the note under the buttons.
        if (!initial?.id && res.data.status === 'PENDING_MEDIA') showFlash('Sent for photos. Track it in Pending.');
        if (!initial?.id && res.data.status === 'PUBLISHED') showFlash('Live in Catalogue!');
        if (!initial?.id) router.replace(`/admin/products/${res.data.id}?created=1`);
        else router.refresh();
      });
    },
    (errs) => {
      setServerError(firstError(errs as FieldErrors) ?? 'Check the highlighted fields.');
      focusFirstInvalid(formRef.current);
    },
  );

  function suggestVariantSku(index: number) {
    const v = getValues(`variants.${index}`);
    if (v.variant_sku || !normalizedSku || !v.color_name) return;
    const color = v.color_name.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 8);
    setValue(`variants.${index}.variant_sku`, `${normalizedSku}-${color}`, { shouldValidate: true });
  }

  function setHero(index: number) {
    getValues('variants').forEach((_, i) => setValue(`variants.${i}.is_hero`, i === index, { shouldDirty: true }));
  }

  async function cancel() {
    if (uploadedThisSession.current.length) await discardUploads(uploadedThisSession.current);
    router.push('/admin/products');
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-4 pb-28 lg:pb-20" noValidate>
      {draft.restored && draftNote ? (
        <DraftRestoredNote
          onDiscard={() => {
            draft.discard();
            form.reset(initial ?? EMPTY);
          }}
          onDismiss={() => setDraftNote(false)}
        />
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>Product</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="SKU code" htmlFor="sku_code" error={errors.sku_code?.message} hint="Printed on stickers, e.g. WL-DC-101">
            <Input id="sku_code" {...register('sku_code')} className="uppercase" autoCapitalize="characters" aria-invalid={!!errors.sku_code} />
          </Field>
          <Field label="Product name" htmlFor="name" error={errors.name?.message}>
            <Input id="name" {...register('name')} aria-invalid={!!errors.name} />
          </Field>
          <Field label="Brand" htmlFor="brand" error={errors.brand?.message}>
            <Select id="brand" {...register('brand')}>
              {BRANDS.map((b) => (
                <option key={b} value={b}>
                  {formatBrandLabel(b)}
                  {b === 'GENERAL' ? ' (agency brands)' : ''}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Sub-brand" htmlFor="sub_brand" hint="Optional, e.g. Mango" error={errors.sub_brand?.message}>
            <Input id="sub_brand" {...register('sub_brand')} />
          </Field>
          <Field label="Categories" htmlFor="categories" className="sm:col-span-2" error={errors.categories?.message} hint="The product appears under every category you add. Press Enter after each.">
            <Controller
              control={control}
              name="categories"
              render={({ field }) => (
                <ChipInput id="categories" value={field.value ?? []} onChange={field.onChange} suggestions={categorySuggestions} placeholder="Dining Chair, Armless Chair" invalid={!!errors.categories} />
              )}
            />
          </Field>
          <Field label="Search tags" htmlFor="tags" className="sm:col-span-2" hint="Optional words staff may search for, e.g. teak, bestseller">
            <Controller control={control} name="tags" render={({ field }) => <ChipInput id="tags" value={field.value ?? []} onChange={field.onChange} />} />
          </Field>
          <Field label="Description" htmlFor="description" className="sm:col-span-2">
            <Textarea id="description" rows={3} {...register('description')} />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Price and tax</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-4">
          <Field label="Dealer price (DP) ₹" htmlFor="dp_price" error={errors.dp_price?.message}>
            <Input id="dp_price" type="number" inputMode="decimal" step="0.01" min="0" {...register('dp_price', { valueAsNumber: true })} aria-invalid={!!errors.dp_price} />
          </Field>
          <Field label="MRP ₹" htmlFor="mrp_price" error={errors.mrp_price?.message}>
            <Input id="mrp_price" type="number" inputMode="decimal" step="0.01" min="0" {...register('mrp_price', { valueAsNumber: true })} aria-invalid={!!errors.mrp_price} />
          </Field>
          <Field label="GST" htmlFor="gst_rate" error={errors.gst_rate?.message}>
            <Select id="gst_rate" {...register('gst_rate', { valueAsNumber: true })}>
              {GST_RATES.map((r) => (
                <option key={r} value={r}>
                  {r}%
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Pieces per set" htmlFor="pieces_per_set" error={errors.pieces_per_set?.message}>
            <Input id="pieces_per_set" type="number" inputMode="numeric" min="1" step="1" {...register('pieces_per_set', { valueAsNumber: true })} />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Specifications</CardTitle>
          <p className="text-sm text-muted">Shown on the product page to all staff, price-free accounts included, so never put a price here.</p>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          {SPEC_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} htmlFor={`spec-${f.key}`} error={errors.specs?.[f.key]?.message}>
              {f.key === 'availability' ? (
                <Select id={`spec-${f.key}`} {...register('specs.availability')} aria-invalid={!!errors.specs?.availability}>
                  <option value="">Not set</option>
                  {AVAILABILITY_OPTIONS.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input id={`spec-${f.key}`} placeholder={f.placeholder} maxLength={f.max} {...register(`specs.${f.key}`)} aria-invalid={!!errors.specs?.[f.key]} />
              )}
            </Field>
          ))}
          <div className="flex flex-col gap-3 sm:col-span-2">
            <p className="text-sm font-medium">
              More details <span className="font-normal text-muted">(optional, e.g. seat height, load capacity)</span>
            </p>
            {extraSpecs.fields.map((f, i) => (
              <div key={f.id} className="flex items-end gap-2">
                <Field label="Detail" className="min-w-0 flex-1" error={errors.specs?.extra?.[i]?.key?.message}>
                  <Input placeholder="Seat height" maxLength={60} {...register(`specs.extra.${i}.key`)} aria-invalid={!!errors.specs?.extra?.[i]?.key} />
                </Field>
                <Field label="Value" className="min-w-0 flex-1" error={errors.specs?.extra?.[i]?.value?.message}>
                  <Input placeholder="46 cm" maxLength={300} {...register(`specs.extra.${i}.value`)} aria-invalid={!!errors.specs?.extra?.[i]?.value} />
                </Field>
                <Button variant="ghost" size="icon" aria-label={`Remove detail ${i + 1}`} onClick={() => extraSpecs.remove(i)}>
                  <Trash2 />
                </Button>
              </div>
            ))}
            {extraSpecs.fields.length < 20 ? (
              <Button variant="outline" size="sm" className="self-start" onClick={() => extraSpecs.append({ key: '', value: '' })}>
                <Plus /> Add detail
              </Button>
            ) : null}
          </div>
          <Field label="About the manufacturer" htmlFor="manufacturer_info" className="sm:col-span-2">
            <Textarea id="manufacturer_info" rows={2} {...register('manufacturer_info')} />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>Colours and photos</CardTitle>
          <Checkbox label="Stamp brand and SKU on new photos" checked={watermark} onChange={(e) => setWatermark(e.target.checked)} />
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {typeof errors.variants?.message === 'string' ? <Alert tone="error">{errors.variants.message}</Alert> : null}
          {errors.variants?.root?.message ? <Alert tone="error">{errors.variants.root.message}</Alert> : null}
          {variants.fields.map((field, i) => (
            <VariantEditor
              key={field.key}
              index={i}
              form={form}
              normalizedSku={normalizedSku}
              watermarkText={watermark ? `${formatBrandLabel(brand ?? 'WESTLA')} · ${normalizedSku}` : null}
              signedUrls={signedUrls}
              onSuggestSku={() => suggestVariantSku(i)}
              onHero={() => setHero(i)}
              onRemove={variants.fields.length > 1 ? () => {
                const wasHero = getValues(`variants.${i}.is_hero`);
                variants.remove(i);
                if (wasHero) setHero(0);
              } : undefined}
              onUploaded={(p) => uploadedThisSession.current.push(p)}
            />
          ))}
          <div>
            <Button
              variant="outline"
              onClick={() =>
                variants.append({ variant_sku: '', color_name: '', color_hex: '#8B5A2B', price_delta: 0, images: [], is_hero: false, is_active: true })
              }
            >
              <Plus /> Add colour
            </Button>
          </div>
        </CardContent>
      </Card>

      {waiting ? null : isNew && !hasPhoto ? (
        <Alert>No photo yet. Saving sends this product to Graphics: it stays hidden and goes live when they add one.</Alert>
      ) : (
        <Checkbox label="Show this product in the catalogue" {...register('is_active')} />
      )}

      {/* Floats above the bottom tab bar on phones and tablets; on desktop it spans the content column beside the sidebar. */}
      <div className="fixed inset-x-3 bottom-[calc(5.75rem+env(safe-area-inset-bottom))] z-30 rounded-panel border border-line/80 bg-surface/90 shadow-float backdrop-blur-xl lg:inset-x-auto lg:right-6 lg:bottom-28 lg:left-6">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-2 px-3 py-2.5 lg:px-4">
          {isNew && !hasPhoto ? (
            <Button type="submit" disabled={saving} onClick={() => (intent.current = 'PENDING_MEDIA')}>
              {saving ? saveLabel : 'Send to Graphics for photos'}
            </Button>
          ) : (
            <>
              <Button type="submit" variant={waiting && hasPhoto ? 'outline' : undefined} disabled={saving} onClick={() => (intent.current = isNew ? 'PUBLISHED' : undefined)}>
                {saveLabel}
              </Button>
              {waiting && hasPhoto ? (
                <Button type="submit" className="order-first" disabled={saving} onClick={() => (intent.current = 'PUBLISHED')}>
                  Save &amp; Publish to Catalogue
                </Button>
              ) : null}
              {isNew ? (
                <Button type="submit" variant="outline" disabled={saving} onClick={() => (intent.current = 'PENDING_MEDIA')}>
                  Send to Graphics for photos
                </Button>
              ) : null}
            </>
          )}
          <Button variant="ghost" onClick={cancel} disabled={saving}>
            Cancel
          </Button>
          {initial?.id ? (
            <Button
              variant="ghost"
              className="ml-auto text-danger"
              disabled={saving}
              onClick={() => {
                if (!confirm('Delete this product, its colours and photos? This cannot be undone.')) return;
                startSave(async () => {
                  const res = await deleteProduct(initial.id!);
                  if (!res.ok) return setServerError(res.error);
                  refreshPendingCounts();
                  router.push('/admin/products');
                });
              }}
            >
              <Trash2 /> Delete product
            </Button>
          ) : null}
          <div className="w-full text-sm" aria-live="polite">
            {serverError ? (
              <span className="text-danger">{serverError}</span>
            ) : saved ? (
              <span role="status" className="text-ok">
                {saved === 'PENDING_MEDIA' ? (
                  'Saved. It is in the Pending list for photos and goes live when they are added.'
                ) : isActive ? (
                  <>
                    Live in Catalogue!{' '}
                    <Link href={`/products/${initial?.id}`} className="hit-44 font-semibold underline underline-offset-4">
                      View in Catalogue →
                    </Link>
                  </>
                ) : (
                  'Saved, and hidden: staff do not see it in the catalogue or search.'
                )}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </form>
  );
}

function VariantEditor({
  index,
  form,
  normalizedSku,
  watermarkText,
  signedUrls,
  onSuggestSku,
  onHero,
  onRemove,
  onUploaded,
}: {
  index: number;
  form: ReturnType<typeof useForm<ProductInput, unknown, ProductData>>;
  normalizedSku: string;
  watermarkText: string | null;
  signedUrls: Record<string, string>;
  onSuggestSku: () => void;
  onHero: () => void;
  onRemove?: () => void;
  onUploaded: (path: string) => void;
}) {
  const { register, control, formState } = form;
  const err = formState.errors.variants?.[index];
  const [variantSku, isHero, colorHex] = useWatch({
    control,
    name: [`variants.${index}.variant_sku`, `variants.${index}.is_hero`, `variants.${index}.color_hex`],
  });

  return (
    <fieldset className="rounded-card border border-line p-3">
      <legend className="flex items-center gap-2 px-1 text-sm font-semibold">
        <span className="size-3.5 rounded-full border border-line" style={{ background: colorHex || 'var(--tint)' }} />
        Colour {index + 1}
        {isHero ? <span className="rounded-full bg-primary px-2 py-0.5 text-xs text-on-primary">Main colour</span> : null}
      </legend>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Colour name" error={err?.color_name?.message}>
          <Input {...register(`variants.${index}.color_name`, { onBlur: onSuggestSku })} placeholder="Walnut" aria-invalid={!!err?.color_name} />
        </Field>
        <Field label="Colour SKU" error={err?.variant_sku?.message}>
          <Input {...register(`variants.${index}.variant_sku`)} className="uppercase" placeholder={normalizedSku ? `${normalizedSku}-WAL` : ''} aria-invalid={!!err?.variant_sku} />
        </Field>
        <Field label="Swatch" error={err?.color_hex?.message}>
          <div className="flex gap-2">
            <Controller
              control={control}
              name={`variants.${index}.color_hex`}
              render={({ field }) => (
                <>
                  <input type="color" aria-label="Pick swatch colour" value={field.value || '#cccccc'} onChange={(e) => field.onChange(e.target.value.toUpperCase())} className="h-10 w-12 cursor-pointer rounded-field border border-line bg-surface p-1" />
                  <Input value={field.value ?? ''} onChange={field.onChange} onBlur={field.onBlur} className="uppercase" />
                </>
              )}
            />
          </div>
        </Field>
        <Field label="Extra price ₹" hint="Added to DP and MRP" error={err?.price_delta?.message}>
          <Input type="number" inputMode="decimal" step="0.01" {...register(`variants.${index}.price_delta`, { valueAsNumber: true })} />
        </Field>
      </div>
      <div className="mt-3">
        <Controller
          control={control}
          name={`variants.${index}.images`}
          render={({ field }) => (
            <VariantImages
              paths={field.value ?? []}
              onChange={field.onChange}
              signedUrls={signedUrls}
              skuCode={normalizedSku}
              variantSku={(variantSku ?? '').trim().toUpperCase()}
              watermarkText={watermarkText}
              onUploaded={onUploaded}
            />
          )}
        />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-4">
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
          <input type="radio" name="hero" checked={!!isHero} onChange={onHero} className="size-4 accent-[var(--accent-strong)]" />
          Main colour (card photo)
        </label>
        <Checkbox label="Available" {...register(`variants.${index}.is_active`)} />
        {onRemove ? (
          <Button variant="ghost" size="sm" className="ml-auto text-danger" onClick={onRemove}>
            <Trash2 /> Remove colour
          </Button>
        ) : null}
      </div>
    </fieldset>
  );
}
