'use client';

import { memo, useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { FormProvider, useForm, useFormContext, useFormState, useWatch } from 'react-hook-form';
import { Plus } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import type { CompareVariant } from '@/components/products/product-photo-editor';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Checkbox, Field, Input } from '@/components/ui/form';
import { presetByName } from '@/lib/color-presets';
import { suggestColourSku } from '@/lib/sku-suggest';
import { useBusyLabel } from '@/lib/use-slow-status';
import { addProductColour, confirmProductMedia, discardUploads, saveProductMedia, saveProductPhotos } from './actions';
import { SENT_FOR_APPROVAL, WAITING_FOR_PRICE } from './approval-copy';
import { BAR_SECOND } from '@/components/ui/task-bar';
import { ActionBar, CancelButton } from './action-bar';
import { ColourCard, PresetRow } from './colour-card';
import { ProductExtrasSection, type ExtrasHandle } from './extras-section';
import type { EditExtras } from '@/lib/product-extras-shared';
import { CoreFields, DetailFields, EntryPanel, EntrySection, TagsField, type Details } from './details-fields';

export type MediaVariant = { id: string; variant_sku: string; color_name: string; color_hex: string | null; images: string[]; is_hero: boolean; is_active?: boolean };

/**
 * `confirm`: a manager has priced it and it waits for photos. `edit`: a live product, photos and colours only (its details
 * change through a request, or in the full form).
 */
export type MediaMode = 'edit' | 'confirm';

type NextStep = { label: string; done: string };
/** `approval`: this person cannot publish, so the photos send it to a Manager instead. */
const nextStep = (approval: boolean): NextStep =>
  approval ? { label: 'Send for approval', done: SENT_FOR_APPROVAL } : { label: 'Save and publish', done: 'Published to the catalogue' };

type Colour = { color_name: string; color_hex: string; images: string[]; is_hero: boolean };
type Values = Details & { tags: string[]; colours: Record<string, Colour> };

const colourValues = (v: MediaVariant, is_hero = v.is_hero): Colour => ({ color_name: v.color_name, color_hex: v.color_hex ?? '', images: v.images, is_hero });

/**
 * The price-free editor: photos, colours (names, swatches, new ones) and main colour; while a product waits for photos, also
 * name, brand, categories, tags, description and specifications. It never receives a price, and saves through database
 * functions that can change nothing else.
 */
export function MediaForm({
  productId,
  skuCode,
  initial,
  tags: storedTags = [],
  variants,
  signedUrls,
  categorySuggestions,
  mode = 'edit',
  approval = false,
  backHref = '/admin/products',
  extras,
}: {
  productId: string;
  skuCode: string;
  initial: Details;
  tags?: string[];
  variants: MediaVariant[];
  signedUrls: Record<string, string>;
  categorySuggestions: string[];
  mode?: MediaMode;
  approval?: boolean;
  backHref?: string;
  /** Video and guide (057); this form never shows order quantities or shades. */
  extras?: EditExtras | null;
}) {
  const router = useRouter();
  const [saving, startSave] = useTransition();
  const [watermark, setWatermark] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const uploaded = useRef<string[]>([]);
  // Ref maps keep live session object URLs for sibling-colour comparison with zero form re-renders.
  const sessionPreviews = useRef<Record<string, string>>({});
  const pendingHeroUrls = useRef<Record<string, string>>({});
  const variantsRef = useRef(variants);
  variantsRef.current = variants;
  const formRef = useRef<HTMLFormElement>(null);
  const extrasRef = useRef<ExtrasHandle>(null);
  const next = mode === 'confirm' ? nextStep(approval) : null;

  const form = useForm<Values>({
    defaultValues: { ...initial, tags: storedTags, colours: Object.fromEntries(variants.map((v) => [v.id, colourValues(v)])) },
  });
  const { getValues, setValue, watch } = form;

  // A colour added from this screen arrives after mount, with whatever the database made of it.
  useEffect(() => {
    for (const v of variants) {
      if (getValues(`colours.${v.id}.images`)) continue;
      const taken = Object.values(getValues('colours') ?? {}).some((c) => c?.is_hero);
      setValue(`colours.${v.id}`, colourValues(v, v.is_hero && !taken));
    }
  }, [variants, getValues, setValue]);

  useEffect(() => {
    const sub = watch(() => setSaved(false));
    return () => sub.unsubscribe();
  }, [watch]);

  /** Saves first; with `then`, the product moves on only after everything on this screen is stored. */
  function save(then: NextStep | null) {
    setError(null);
    setSaved(false);
    if (formRef.current?.querySelector('[data-uploading]')) return setError('Files are still uploading. Save again in a moment.');
    const values = getValues();
    startSave(async () => {
      try {
        // Colour names travel only when changed.
        const colours = variants.map((v) => {
          const c = values.colours[v.id] ?? colourValues(v);
          const renamed = c.color_name !== v.color_name || c.color_hex !== (v.color_hex ?? '');
          return { id: v.id, images: c.images ?? [], is_hero: !!c.is_hero, ...(renamed ? { color_name: c.color_name, color_hex: c.color_hex } : {}) };
        });
        const res =
          mode === 'edit'
            ? await saveProductPhotos({ id: productId, variants: colours })
            : await saveProductMedia({
                id: productId,
                name: values.name,
                brand: values.brand,
                categories: values.categories,
                description: values.description,
                specs: values.specs,
                ...(JSON.stringify(values.tags) === JSON.stringify(storedTags) ? {} : { tags: values.tags }),
                variants: colours,
              });
        if (!res.ok) return setError(res.error);
        uploaded.current = [];
        const files = await extrasRef.current?.save(productId);
        if (files && !files.ok) return setError(files.error);
        if (then) {
          const moved = await confirmProductMedia(productId);
          if (!moved.ok) return setError(moved.error);
          // A draft that came without a price (a bulk sheet, 051) goes to a Manager to price first, then to approval.
          showFlash(moved.data?.status === 'PENDING_PRICING' ? WAITING_FOR_PRICE : then.done);
          refreshPendingCounts();
          if (approval) {
            router.push(backHref === '/pending' ? '/pending?tab=mine' : backHref);
          } else {
            // Published: this page now renders the "Published to the catalogue" panel with the link to the product.
            router.refresh();
            window.scrollTo({ top: 0 });
          }
          return;
        }
        setSaved(true);
        showFlash(mode === 'edit' ? 'Photos saved' : 'Saved for later');
        router.push(backHref);
      } catch {
        setError('That did not save. Check the connection and try again.');
      }
    });
  }

  async function cancel() {
    if (uploaded.current.length) await discardUploads(uploaded.current);
    await extrasRef.current?.discard();
    router.push(backHref);
  }

  const setHero = useCallback(
    (prefix: string) => {
      for (const id of Object.keys(getValues('colours'))) setValue(`colours.${id}.is_hero`, prefix === `colours.${id}`, { shouldDirty: true });
    },
    [getValues, setValue],
  );
  const onUploaded = useCallback((path: string) => {
    uploaded.current.push(path);
  }, []);
  const onPreviewUrl = useCallback((path: string, url: string) => {
    sessionPreviews.current[path] = url;
  }, []);
  const onPendingHeroUrl = useCallback((id: string, url: string | null) => {
    if (url) pendingHeroUrls.current[id] = url;
    else delete pendingHeroUrls.current[id];
  }, []);
  const getCompareVariants = useCallback(
    (excludeId: string): CompareVariant[] => {
      const colours = getValues('colours') ?? {};
      const list = variantsRef.current;
      const siblings: Array<CompareVariant & { hero: boolean }> = [];
      for (let i = 0; i < list.length; i++) {
        const v = list[i];
        if (v.id === excludeId) continue;
        const c = colours[v.id];
        const firstPath = (c?.images ?? v.images)?.[0];
        const previewUrl =
          (firstPath ? (sessionPreviews.current[firstPath] ?? signedUrls[firstPath]) : undefined) ??
          pendingHeroUrls.current[v.id];
        if (!previewUrl) continue;
        siblings.push({
          id: v.id,
          label: (c?.color_name ?? v.color_name)?.trim() || v.variant_sku?.trim() || `Colour ${i + 1}`,
          colorHex: (c?.color_hex ?? v.color_hex) || null,
          previewUrl,
          hero: !!(c?.is_hero ?? v.is_hero),
        });
      }
      siblings.sort((a, b) => Number(b.hero) - Number(a.hero));
      return siblings.map(({ id, label, colorHex, previewUrl }) => ({ id, label, colorHex, previewUrl }));
    },
    [getValues, signedUrls],
  );

  return (
    <FormProvider {...form}>
      <form
        ref={formRef}
        onSubmit={(e) => {
          e.preventDefault();
          save(next);
        }}
        className="fast-entry flex flex-col gap-4"
        noValidate
      >
        <EntryPanel>
          <EntrySection title="Colours and photos" aside={<Checkbox label="Stamp brand and code on new photos" checked={watermark} onChange={(e) => setWatermark(e.target.checked)} />}>
            {variants.length === 0 ? <Alert>This product has no colours yet. Add one below.</Alert> : null}
            <div className="divide-y divide-line empty:hidden">
              {variants.map((v, i) => (
                <SavedColour
                  key={v.id}
                  id={v.id}
                  index={i}
                  sku={skuCode}
                  variantSku={v.variant_sku}
                  hidden={v.is_active === false}
                  signedUrls={signedUrls}
                  watermark={watermark}
                  onHero={setHero}
                  onUploaded={onUploaded}
                  onPreviewUrl={onPreviewUrl}
                  onPendingHeroUrl={onPendingHeroUrl}
                  getCompareVariants={getCompareVariants}
                />
              ))}
            </div>
            <AddColour productId={productId} skuCode={skuCode} />
          </EntrySection>

          {mode === 'confirm' ? (
            <EntrySection title="Name and brand">
              <CoreFields categorySuggestions={categorySuggestions} sku={false} />
            </EntrySection>
          ) : null}

          {extras ? <ProductExtrasSection ref={extrasRef} initial={extras} filesOnly /> : null}

          {mode === 'confirm' ? (
            <EntrySection title="Details">
              <DetailFields />
              <TagsField />
            </EntrySection>
          ) : null}
        </EntryPanel>

        <SaveBar next={next} variants={variants} saving={saving} error={error} saved={saved} onSaveOnly={() => save(null)} onCancel={cancel} files={!!extras} />
      </form>
    </FormProvider>
  );
}

/** Keeps the card's `fixed` codes stable between renders, so the card itself stays memoized. */
const SavedColour = memo(function SavedColour({
  id,
  sku,
  variantSku,
  hidden,
  ...card
}: {
  id: string;
  index: number;
  sku: string;
  variantSku: string;
  hidden: boolean;
  signedUrls: Record<string, string>;
  watermark: boolean;
  onHero: (prefix: string) => void;
  onUploaded: (path: string) => void;
  onPreviewUrl: (path: string, url: string) => void;
  onPendingHeroUrl: (id: string, url: string | null) => void;
  getCompareVariants: (excludeId: string) => CompareVariant[];
}) {
  const [fixed] = useState(() => ({ sku, variantSku }));
  return <ColourCard prefix={`colours.${id}`} compareKey={id} fixed={fixed} hiddenColour={hidden} {...card} />;
});

function SaveBar({
  next,
  variants,
  saving,
  error,
  saved,
  onSaveOnly,
  onCancel,
  files,
}: {
  files: boolean;
  next: NextStep | null;
  variants: MediaVariant[];
  saving: boolean;
  error: string | null;
  saved: boolean;
  onSaveOnly: () => void;
  onCancel: () => void;
}) {
  const { control } = useFormContext<Values>();
  const colours = useWatch({ control, name: 'colours' });
  const { isDirty } = useFormState({ control });
  const hasPhoto = variants.some((v) => (v.is_active ?? true) && ((colours?.[v.id]?.images ?? v.images).length ?? 0) > 0);
  const saveLabel = useBusyLabel(saving, 'Saving…', next ? 'Save for later' : files ? 'Save photos and files' : 'Save changes');
  return (
    <ActionBar
      status={
        error ? (
          <span className="text-danger">{error}</span>
        ) : saved ? (
          <span role="status" className="text-ok">
            Saved
          </span>
        ) : next && !hasPhoto ? (
          <span className="text-muted">Add at least one photo first.</span>
        ) : isDirty ? (
          <span className="font-medium text-gold-ink">Unsaved changes</span>
        ) : null
      }
    >
      <Button type="submit" disabled={saving || (!!next && !hasPhoto)}>
        {next ? (saving ? 'Saving…' : next.label) : saveLabel}
      </Button>
      {next ? (
        <Button variant="outline" className={BAR_SECOND} onClick={onSaveOnly} disabled={saving}>
          {saveLabel}
        </Button>
      ) : null}
      <CancelButton onClick={onCancel} disabled={saving} />
    </ActionBar>
  );
}

/**
 * Adds a colour on its own, straight away (its photos are uploaded once it exists). Not a nested form: it sits inside the
 * editor's form, so its button is a plain one and Enter in its boxes adds the colour instead of saving the product.
 */
const AddColour = memo(function AddColour({ productId, skuCode }: { productId: string; skuCode: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [adding, startAdd] = useTransition();
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [hex, setHex] = useState('');
  const [error, setError] = useState<string | null>(null);
  const suggested = suggestColourSku(skuCode, name);
  const finalSku = sku.trim() || suggested;

  function add() {
    if (adding || !finalSku || !name.trim()) return;
    setError(null);
    startAdd(async () => {
      try {
        const res = await addProductColour({ product_id: productId, variant_sku: finalSku, color_name: name, color_hex: hex });
        if (!res.ok) return setError(res.error);
        setSku('');
        setName('');
        setHex('');
        setOpen(false);
        showFlash('Colour added. Now add its photos.');
        router.refresh();
      } catch {
        setError('That did not save. Check the connection and try again.');
      }
    });
  }

  function close() {
    if (adding) return;
    setOpen(false);
    setError(null);
  }

  return (
    <>
      <Button variant="outline" className="self-start" onClick={() => setOpen(true)}>
        <Plus aria-hidden /> Add colour
      </Button>
      {/* This dialog sits inside the editor's <form> in the DOM: no <form> of its own, footer buttons are type="button", and Enter
          in a box adds the colour instead of submitting "Save photos". */}
      <FloatingDialog
        open={open}
        onClose={close}
        title="Add colour"
        note="The colour is saved straight away. Its photos come next."
        size="sm"
        busy={adding}
        footer={
          <DialogActions>
            <Button variant="ghost" onClick={close} disabled={adding}>
              Cancel
            </Button>
            <Button onClick={add} disabled={adding || !finalSku || !name.trim()}>
              {adding ? 'Adding…' : 'Add this colour'}
            </Button>
          </DialogActions>
        }
      >
        <div
          className="flex flex-col gap-3"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
              e.preventDefault();
              add();
            }
          }}
        >
          <div className="grid gap-3">
            <Field label="Colour name" htmlFor="new-colour-name">
              <Input
                id="new-colour-name"
                maxLength={60}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  const preset = presetByName(e.target.value);
                  if (preset) setHex(preset.hex);
                }}
              />
            </Field>
            <div className="grid grid-cols-[1fr_auto] items-end gap-3">
              <Field label="Colour code" htmlFor="new-colour-sku">
                <Input id="new-colour-sku" maxLength={50} value={sku} placeholder={suggested || `${skuCode}-WAL`} onChange={(e) => setSku(e.target.value)} className="uppercase" />
              </Field>
              <Field label="Swatch" htmlFor="new-colour-hex">
                <input id="new-colour-hex" type="color" value={/^#[0-9A-Fa-f]{6}$/.test(hex) ? hex : '#cccccc'} onChange={(e) => setHex(e.target.value.toUpperCase())} className="size-11 cursor-pointer rounded-full border border-line bg-surface p-1" />
              </Field>
            </div>
          </div>
          <PresetRow
            onPick={(p) => {
              setHex(p.hex);
              if (!name.trim() || presetByName(name)) setName(p.name);
            }}
          />
          {error ? <Alert tone="error">{error}</Alert> : null}
        </div>
      </FloatingDialog>
    </>
  );
});
