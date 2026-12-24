'use client';

import { memo, useCallback, useEffect, useRef, useState, useTransition } from 'react';
import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { FormProvider, useFieldArray, useForm, useFormContext, useFormState, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Plus, Trash2 } from 'lucide-react';
import { DraftRestoredNote, useFormDraft } from '@/components/draft-keeper';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import type { CompareVariant } from '@/components/products/product-photo-editor';
import { runSafeAction } from '@/lib/net-action';
import { focusFirstInvalid } from '@/lib/form-focus';
import { useBusyLabel } from '@/lib/use-slow-status';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/form';
import { BRANDS } from '@/lib/types';
import { GST_RATES, emptySpecs, productSchema, type ProductData, type ProductInput } from '@/lib/validation/product';
import type { PublishStatus } from '@/lib/publish';
import { deleteProduct, discardUploads, saveProduct, submitProductForApproval } from './actions';
import { SENT_FOR_APPROVAL } from './approval-copy';
import { AVAILABILITY_EVENT } from './availability-card';
import { VISIBILITY_EVENT } from './product-lifecycle-card';
import { PriceWarning } from './price-warning';
import { BAR_SECOND } from '@/components/ui/task-bar';
import { ActionBar, CancelButton } from './action-bar';
import { ColourCard } from './colour-card';
import { ProductExtrasSection, type ExtrasHandle } from './extras-section';
import type { EditExtras } from '@/lib/product-extras-shared';
import { CoreFields, DetailFields, EntryPanel, EntrySection, TagsField, useFieldError } from './details-fields';
import { AutoSkuContext, useAutoSku } from './use-auto-sku';

const newColour = (is_hero: boolean) => ({ variant_sku: '', color_name: '', color_hex: '', price_delta: 0, images: [], is_hero, is_active: true });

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
  variants: [newColour(true)],
};

const DRAFT_TEXT = ['sku_code', 'name', 'sub_brand', 'description', 'manufacturer_info'] as const;

/** What "Save & add another" carries over to the next product. */
type Seed = Pick<ProductInput, 'brand' | 'sub_brand' | 'categories' | 'gst_rate' | 'pieces_per_set'>;
type Added = { id: string; name: string; status: PublishStatus };

type Props = {
  initial?: ProductInput;
  categorySuggestions: string[];
  signedUrls: Record<string, string>;
  status?: PublishStatus;
  /** `approval` (039): for people who cannot publish. Everything is entered, prices included, and sent to a Manager. */
  mode?: 'direct' | 'approval';
  backHref?: string;
  /** Order quantities, shades, video and guide (057). Null or absent = not available, so nothing about them is shown or saved. */
  extras?: EditExtras | null;
  /** The Stock section of a saved product (it saves by itself). Without it, availability is one of the details. */
  stock?: React.ReactNode;
  /** What follows the form's own panel: the QR label, the visibility switch and Delete. */
  tools?: React.ReactNode;
};

/**
 * Full product editor, prices included. Direct (manage_products): a new product without photos goes to Graphics, saved as
 * PENDING_MEDIA, hidden, and goes live when they add one. Approval (media-only, e.g. Digital Marketing): the same fields,
 * saved hidden as PENDING_APPROVAL; nothing here can publish. `status` is the stored state of an existing product.
 */
export function ProductForm(props: Props) {
  // A new round remounts the editor: the one reliable way to clear every box, photo strip and draft at once.
  const [round, setRound] = useState(0);
  const [seed, setSeed] = useState<Seed>();
  const [added, setAdded] = useState<Added>();
  return (
    <>
      {added ? (
        <p role="status" className="rounded-card border border-line bg-surface px-4 py-3 text-sm">
          {added.status === 'PENDING_APPROVAL' ? (
            <>
              <span className="font-semibold text-ok">{added.name}.</span> {SENT_FOR_APPROVAL}{' '}
            </>
          ) : (
            <>
              <span className="font-semibold text-ok">Saved {added.name}.</span>{' '}
              {added.status === 'PENDING_MEDIA' ? 'Photos are required. See Pending.' : 'It is published to the catalogue.'}{' '}
            </>
          )}
          <Link href={added.status === 'PENDING_APPROVAL' ? `/pending/products/${added.id}` : `/admin/products/${added.id}`} className="hit-44 font-semibold underline underline-offset-4">
            Open it
          </Link>
        </p>
      ) : null}
      <ProductEditor
        key={round}
        {...props}
        seed={seed}
        onRestart={() => setRound((r) => r + 1)}
        onAnother={(next, done) => {
          setSeed(next);
          setAdded(done);
          setRound((r) => r + 1);
          window.scrollTo({ top: 0 });
        }}
      />
    </>
  );
}

function ProductEditor({
  initial,
  categorySuggestions,
  signedUrls,
  status,
  mode = 'direct',
  backHref = '/admin/products',
  extras,
  stock,
  tools,
  seed,
  onRestart,
  onAnother,
}: Props & { seed?: Seed; onRestart: () => void; onAnother: (seed: Seed, added: Added) => void }) {
  const router = useRouter();
  const [saving, startSave] = useTransition();
  const [serverError, setServerError] = useState<string | null>(null);
  const [askDelete, setAskDelete] = useState(false);
  const [saved, setSaved] = useState<{ status: PublishStatus; active: boolean } | null>(null);
  const intent = useRef<ProductInput['publish_status']>(undefined);
  const again = useRef(false);
  const [watermark, setWatermark] = useState(false);
  const uploadedThisSession = useRef<string[]>([]);
  // Ref maps keep live session object URLs for sibling-colour comparison with zero form re-renders.
  const sessionPreviews = useRef<Record<string, string>>({});
  const pendingHeroUrls = useRef<Record<string, string>>({});
  const variantKeysRef = useRef<string[]>([]);
  const formRef = useRef<HTMLFormElement>(null);
  const extrasRef = useRef<ExtrasHandle>(null);

  // Nothing here subscribes to values or form state, so typing never re-renders this component. Errors appear on save and
  // clear as each box is left.
  const form = useForm<ProductInput, unknown, ProductData>({
    resolver: zodResolver(productSchema),
    defaultValues: initial ?? { ...EMPTY, ...seed },
    mode: 'onSubmit',
    reValidateMode: 'onBlur',
  });
  const { control, handleSubmit, setValue, getValues, watch } = form;
  const variants = useFieldArray({ control, name: 'variants', keyName: 'key' });
  variantKeysRef.current = variants.fields.map((f) => f.key);
  const isNew = !initial?.id;
  const approval = mode === 'approval';
  const waiting = !!status && status !== 'PUBLISHED';
  const autoSku = useAutoSku(form, { product: isNew });

  // The Stock section and the "Visible in catalogue" switch save by themselves; the form's own values follow them.
  useEffect(() => {
    if (isNew) return;
    const onSaved = (e: Event) => setValue('specs.availability', (e as CustomEvent<NonNullable<ProductInput['specs']>['availability']>).detail);
    const onVisible = (e: Event) => setValue('is_active', (e as CustomEvent<boolean>).detail);
    window.addEventListener(AVAILABILITY_EVENT, onSaved);
    window.addEventListener(VISIBILITY_EVENT, onVisible);
    return () => {
      window.removeEventListener(AVAILABILITY_EVENT, onSaved);
      window.removeEventListener(VISIBILITY_EVENT, onVisible);
    };
  }, [isNew, setValue]);

  // Text fields survive an idle lock for the same editor (2 h, this tab). Never prices, colours or photos.
  const draft = useFormDraft(
    initial?.id ? `/admin/products/${initial.id}` : '/admin/products/new',
    () => {
      const v = getValues();
      return {
        sku_code: v.sku_code ?? '', name: v.name ?? '', brand: v.brand ?? '', sub_brand: v.sub_brand ?? '', categories: v.categories ?? [],
        tags: v.tags ?? [], description: v.description ?? '', manufacturer_info: v.manufacturer_info ?? '',
      };
    },
    (d) => {
      for (const k of DRAFT_TEXT) if (typeof d[k] === 'string') setValue(k, d[k] as string, { shouldDirty: true });
      if (typeof d.brand === 'string' && (BRANDS as readonly string[]).includes(d.brand)) setValue('brand', d.brand as ProductInput['brand'], { shouldDirty: true });
      if (Array.isArray(d.categories)) setValue('categories', d.categories as string[], { shouldDirty: true });
      if (Array.isArray(d.tags)) setValue('tags', d.tags as string[], { shouldDirty: true });
    },
  );
  const [draftNote, setDraftNote] = useState(true);
  const { touch } = draft;
  useEffect(() => {
    const sub = watch(() => touch());
    return () => sub.unsubscribe();
  }, [watch, touch]);

  const onSubmit = handleSubmit(
    (data) => {
      setServerError(null);
      setSaved(null);
      if (formRef.current?.querySelector('[data-uploading]')) return setServerError('Files are still uploading. Save again in a moment.');
      const extrasProblem = extrasRef.current?.problem();
      if (extrasProblem) return setServerError(extrasProblem);
      const publish_status = intent.current;
      const another = again.current;
      const carryOn = (added: Added) => {
        const v = getValues();
        onAnother({ brand: v.brand, sub_brand: v.sub_brand, categories: v.categories, gst_rate: v.gst_rate, pieces_per_set: v.pieces_per_set }, added);
      };
      if (approval) {
        if (!data.variants.some((v) => v.is_active && v.images.length)) return setServerError('Add at least one photo before sending.');
        return startSave(async () => {
          const res = await runSafeAction(() => submitProductForApproval(data));
          if (!res.ok) return setServerError(res.error);
          uploadedThisSession.current = [];
          draft.done();
          refreshPendingCounts();
          const files = await extrasRef.current?.save(res.data.id);
          if (files && !files.ok) {
            // The product is in: saying "not saved" would invite a second copy.
            showFlash(`Sent for approval, but the files were not saved. ${files.error}`);
            return router.push(`/pending/products/${res.data.id}`);
          }
          showFlash(SENT_FOR_APPROVAL);
          if (another) return carryOn({ id: res.data.id, name: data.name, status: 'PENDING_APPROVAL' });
          router.push(backHref === '/admin/products' ? '/pending?tab=mine' : backHref);
        });
      }
      startSave(async () => {
        const res = await runSafeAction(() => saveProduct({ ...data, publish_status }));
        if (!res.ok) return setServerError(res.error);
        uploadedThisSession.current = [];
        draft.done();
        refreshPendingCounts();
        const more = await extrasRef.current?.save(res.data.id);
        if (more && !more.ok) {
          if (!isNew) return setServerError(`The product was saved. ${more.error}`);
          showFlash(`Product saved. ${more.error}`);
          return router.replace(`/admin/products/${res.data.id}`);
        }
        if (another) {
          showFlash(`Saved ${data.name}`);
          return carryOn({ id: res.data.id, name: data.name, status: res.data.status });
        }
        // A waiting product's switch is off only because it was waiting. The form keeps its first values across a refresh,
        // so without this the next "Save product" would hide the product that has just gone live.
        if (waiting && res.data.status === 'PUBLISHED') setValue('is_active', true);
        setSaved({ status: res.data.status, active: !!getValues('is_active') });
        if (isNew) {
          // A new product moves to its own page, which would drop the note under the buttons.
          if (res.data.status === 'PENDING_MEDIA') showFlash('Saved. The photo team is asked for photos.');
          if (res.data.status === 'PUBLISHED') showFlash('Published to the catalogue');
          router.replace(`/admin/products/${res.data.id}?created=1`);
          return;
        }
        if (res.data.status === 'PENDING_MEDIA') showFlash('Saved. It is in the Pending list for photos.');
        else if (waiting && res.data.status === 'PUBLISHED') showFlash('Published to the catalogue');
        else if (!getValues('is_active')) showFlash('Saved, and hidden from the catalogue.');
        else showFlash(`Saved ${data.name}`);
        router.push(backHref);
      });
    },
    () => {
      setServerError('Not saved. Check the highlighted fields.');
      focusFirstInvalid(formRef.current);
    },
  );

  const setHero = useCallback(
    (prefix: string) => {
      getValues('variants').forEach((_, i) => setValue(`variants.${i}.is_hero`, prefix === `variants.${i}`, { shouldDirty: true }));
    },
    [getValues, setValue],
  );
  const { remove } = variants;
  const removeColour = useCallback(
    (index: number) => {
      const wasHero = getValues(`variants.${index}.is_hero`);
      remove(index);
      if (wasHero) setHero('variants.0');
    },
    [getValues, remove, setHero],
  );
  const onUploaded = useCallback((path: string) => {
    uploadedThisSession.current.push(path);
  }, []);
  const onPreviewUrl = useCallback((path: string, url: string) => {
    sessionPreviews.current[path] = url;
  }, []);
  const onPendingHeroUrl = useCallback((key: string, url: string | null) => {
    if (url) pendingHeroUrls.current[key] = url;
    else delete pendingHeroUrls.current[key];
  }, []);
  // Reads only colour name, SKU, swatch hex, images and hero flag (never prices or stock).
  const getCompareVariants = useCallback(
    (excludeKey: string): CompareVariant[] => {
      const list = getValues('variants') ?? [];
      const keys = variantKeysRef.current;
      const siblings: Array<CompareVariant & { hero: boolean }> = [];
      for (let i = 0; i < list.length; i++) {
        const key = keys[i] ?? String(i);
        if (key === excludeKey) continue;
        const v = list[i];
        const firstPath = v.images?.[0];
        const previewUrl =
          (firstPath ? (sessionPreviews.current[firstPath] ?? signedUrls[firstPath]) : undefined) ??
          pendingHeroUrls.current[key];
        if (!previewUrl) continue;
        siblings.push({
          id: key,
          label: v.color_name?.trim() || v.variant_sku?.trim() || `Colour ${i + 1}`,
          colorHex: v.color_hex || null,
          previewUrl,
          hero: !!v.is_hero,
        });
      }
      siblings.sort((a, b) => Number(b.hero) - Number(a.hero));
      return siblings.map(({ id, label, colorHex, previewUrl }) => ({ id, label, colorHex, previewUrl }));
    },
    [getValues, signedUrls],
  );

  const requestSave = useCallback((publish: ProductInput['publish_status'], another: boolean) => {
    intent.current = publish;
    again.current = another;
  }, []);

  async function cancel() {
    if (uploadedThisSession.current.length) await discardUploads(uploadedThisSession.current);
    await extrasRef.current?.discard();
    router.push(backHref);
  }

  function remove_() {
    if (!initial?.id) return;
    setServerError(null);
    startSave(async () => {
      const res = await runSafeAction(() => deleteProduct(initial.id!));
      if (!res.ok) {
        setAskDelete(false);
        return setServerError(res.error);
      }
      refreshPendingCounts();
      router.push(backHref);
    });
  }

  const nameSection = (
    <EntrySection title="Name and brand">
      <CoreFields categorySuggestions={categorySuggestions} sku autoSku={isNew} autoFocus={isNew} />
      <SubBrandField />
    </EntrySection>
  );
  const photoSection = (
    <EntrySection title="Colours and photos" aside={<Checkbox label="Stamp brand and code on new photos" checked={watermark} onChange={(e) => setWatermark(e.target.checked)} />}>
      <VariantsError />
      <div className="divide-y divide-line">
        {variants.fields.map((field, i) => (
          <ColourCard
            key={field.key}
            prefix={`variants.${i}`}
            index={i}
            signedUrls={signedUrls}
            watermark={watermark}
            onHero={setHero}
            onUploaded={onUploaded}
            compareKey={field.key}
            onPreviewUrl={onPreviewUrl}
            onPendingHeroUrl={onPendingHeroUrl}
            getCompareVariants={getCompareVariants}
            onRemove={variants.fields.length > 1 ? removeColour : undefined}
            Extra={VariantExtra}
          />
        ))}
      </div>
      <Button variant="outline" className="self-start" onClick={() => variants.append(newColour(false))}>
        <Plus /> Add colour
      </Button>
    </EntrySection>
  );

  return (
    <FormProvider {...form}>
      <AutoSkuContext.Provider value={autoSku}>
        <form ref={formRef} onSubmit={onSubmit} onBlur={draft.flush} className="fast-entry flex flex-col gap-4" noValidate>
          {draft.restored && draftNote ? (
            <DraftRestoredNote
              onDiscard={() => {
                setDraftNote(false);
                draft.discard();
                onRestart();
              }}
            />
          ) : null}

          {/* A new product starts with its name: the photo folder is named after the codes, which come from it. */}
          <EntryPanel>
            {isNew ? nameSection : null}
            {photoSection}
            {isNew ? null : nameSection}

            <EntrySection title="Prices">
              <PricingFields />
            </EntrySection>

            {stock ? <EntrySection title="Stock">{stock}</EntrySection> : null}

            {extras ? <ProductExtrasSection ref={extrasRef} initial={extras} filesOnly={approval} /> : null}

            <EntrySection title="Details">
              <DetailFields moreFilled={!!initial?.manufacturer_info} more={<ManufacturerInfo />} availability={!stock} />
            </EntrySection>

            <EntrySection title="Search words">
              <TagsField />
            </EntrySection>
          </EntryPanel>

          {tools}

          {approval ? (
            <Alert>A Manager checks every detail and price before this shows in the catalogue.</Alert>
          ) : (
            <Visibility
              isNew={isNew}
              saving={saving}
              onSendForPhotos={() => {
                requestSave('PENDING_MEDIA', false);
                formRef.current?.requestSubmit();
              }}
            />
          )}

          {initial?.id && !approval && status !== 'PUBLISHED' ? (
            <>
              <Button variant="ghost" className="self-start text-danger" disabled={saving} onClick={() => setAskDelete(true)}>
                <Trash2 /> Delete product
              </Button>
              {/* A dialog inside this <form> adds no <form> of its own; its buttons are type="button". */}
              <FloatingDialog
                open={askDelete}
                onClose={() => setAskDelete(false)}
                title="Delete this product?"
                note="Its colours and photos go too. This cannot be undone."
                size="sm"
                busy={saving}
                focusSelector={null}
                footer={
                  <DialogActions>
                    <Button variant="ghost" onClick={() => setAskDelete(false)} disabled={saving}>
                      Cancel
                    </Button>
                    <Button variant="destructive" onClick={remove_} disabled={saving}>
                      <Trash2 aria-hidden /> {saving ? 'Deleting…' : 'Delete product'}
                    </Button>
                  </DialogActions>
                }
              >
                <p className="text-sm text-ink-2">{initial?.name ? `“${initial.name}” will be removed from every catalogue and list.` : 'The product will be removed from every catalogue and list.'}</p>
              </FloatingDialog>
            </>
          ) : null}

          <SaveBar
            approval={approval}
            isNew={isNew}
            waiting={waiting}
            saving={saving}
            onIntent={requestSave}
            onCancel={cancel}
            status={
              serverError ? (
                <span className="text-danger">{serverError}</span>
              ) : saved ? (
                <span role="status" className="text-ok">
                  {saved.status === 'PENDING_MEDIA' ? (
                    'Saved. It is in the Pending list for photos and goes live when they are added.'
                  ) : saved.active ? (
                    <>
                      Saved. Published to the catalogue.{' '}
                      <Link href={`/products/${initial?.id}`} className="hit-44 font-semibold underline underline-offset-4">
                        View in catalogue
                      </Link>
                    </>
                  ) : (
                    'Saved, and hidden: staff do not see it in the catalogue or search.'
                  )}
                </span>
              ) : null
            }
          />
        </form>
      </AutoSkuContext.Provider>
    </FormProvider>
  );
}

const noWheel = (e: React.WheelEvent<HTMLInputElement>) => e.currentTarget.blur();

/** Prices and pack size: this file only, so the Graphics forms cannot show them. */
const PricingFields = memo(function PricingFields() {
  const { register } = useFormContext<ProductInput>();
  const mrp = useFieldError('mrp_price');
  const dp = useFieldError('dp_price');
  const gst = useFieldError('gst_rate');
  const pieces = useFieldError('pieces_per_set');
  return (
    <>
      <p className="-mt-2 text-sm text-muted">In rupees. Retail includes GST; GST is added to the dealer price.</p>
      <div className="grid grid-cols-2 items-start gap-3 sm:grid-cols-3">
        <Field label="Retail price (MRP)" htmlFor="mrp_price" error={mrp}>
          <Input id="mrp_price" type="number" inputMode="decimal" step="0.01" min="0" onWheel={noWheel} className="px-3 tabular-nums" aria-invalid={!!mrp} {...register('mrp_price', { valueAsNumber: true })} />
        </Field>
        <Field label="Dealer price" htmlFor="dp_price" error={dp}>
          <Input id="dp_price" type="number" inputMode="decimal" step="0.01" min="0" onWheel={noWheel} className="px-3 tabular-nums" aria-invalid={!!dp} {...register('dp_price', { valueAsNumber: true })} />
        </Field>
        <Field label="GST %" htmlFor="gst_rate" error={gst}>
          <Select id="gst_rate" className="px-3 tabular-nums" {...register('gst_rate', { valueAsNumber: true })}>
            {GST_RATES.map((r) => (
              <option key={r} value={r}>
                {r}%
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <PriceWarning />
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Field label="Pieces per set" htmlFor="pieces_per_set" error={pieces}>
          <Input id="pieces_per_set" type="number" inputMode="numeric" min="1" step="1" onWheel={noWheel} className="tabular-nums" aria-invalid={!!pieces} {...register('pieces_per_set', { valueAsNumber: true })} />
        </Field>
      </div>
    </>
  );
});

function SubBrandField() {
  const { register } = useFormContext<ProductInput>();
  return (
    <Field label="Sub-brand (optional)" htmlFor="sub_brand" className="sm:max-w-[calc(50%-0.5rem)]">
      <Input id="sub_brand" maxLength={60} placeholder="Mango" {...register('sub_brand')} />
    </Field>
  );
}

function ManufacturerInfo() {
  const { register } = useFormContext<ProductInput>();
  return (
    <Field label="About the manufacturer" htmlFor="manufacturer_info" className="sm:col-span-2">
      <Textarea id="manufacturer_info" rows={2} maxLength={1000} {...register('manufacturer_info')} />
    </Field>
  );
}

/** A colour's availability switch and, when one is set or asked for, its extra price (0 for nearly every colour). */
function VariantExtra({ prefix }: { prefix: string }) {
  const { register, getValues } = useFormContext<ProductInput>();
  const at = prefix as `variants.${number}`;
  const [priced, setPriced] = useState(() => !!getValues(`${at}.price_delta`));
  const error = useFieldError(`${prefix}.price_delta`);
  return (
    <>
      <Checkbox label="Available" className="min-h-11" {...register(`${at}.is_active`)} />
      {priced || error ? (
        <label className="inline-flex items-center gap-2 text-[13px] font-semibold text-ink-2">
          Extra price ₹
          <Input type="number" inputMode="decimal" step="0.01" onWheel={noWheel} className="w-28 px-3 tabular-nums" aria-invalid={!!error} {...register(`${at}.price_delta`, { valueAsNumber: true })} />
          <span className="font-normal text-muted">added to both prices</span>
        </label>
      ) : (
        <Button variant="outline" size="sm" className="h-11" onClick={() => setPriced(true)}>
          <Plus aria-hidden /> Add extra price for this colour
        </Button>
      )}
    </>
  );
}

function VariantsError() {
  const own = useFieldError('variants');
  const root = useFieldError('variants.root');
  const message = own ?? root;
  return message ? <Alert tone="error">{message}</Alert> : null;
}

function useHasPhoto() {
  const { control } = useFormContext<ProductInput>();
  const variants = useWatch({ control, name: 'variants' });
  return (variants ?? []).some((v) => (v.is_active ?? true) && (v.images?.length ?? 0) > 0);
}

function Visibility({ isNew, saving, onSendForPhotos }: { isNew: boolean; saving: boolean; onSendForPhotos: () => void }) {
  const { register } = useFormContext<ProductInput>();
  const hasPhoto = useHasPhoto();
  // A saved product has its own switch at the end of the page.
  if (!isNew) return null;
  if (!hasPhoto) return <Alert>No photo yet. Save without photos to queue it for the photo team; it goes live once photos are added.</Alert>;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-1">
      <Checkbox label="Visible in catalogue" className="min-h-11" {...register('is_active')} />
      <Button variant="outline" disabled={saving} onClick={onSendForPhotos}>
        Ask for more photos first
      </Button>
    </div>
  );
}

function SaveBar({
  approval,
  isNew,
  waiting,
  saving,
  status,
  onIntent,
  onCancel,
}: {
  approval: boolean;
  isNew: boolean;
  waiting: boolean;
  saving: boolean;
  status: React.ReactNode;
  onIntent: (publish: ProductInput['publish_status'], another: boolean) => void;
  onCancel: () => void;
}) {
  const hasPhoto = useHasPhoto();
  const { control } = useFormContext<ProductInput>();
  const { isDirty } = useFormState({ control });
  const unsaved = isDirty && !isNew ? <span className="font-medium text-gold-ink">Unsaved changes</span> : null;
  const publish = waiting && hasPhoto;
  const forPhotos = isNew && !hasPhoto;
  const label = useBusyLabel(saving, 'Saving…', 'Save product');
  const sending = useBusyLabel(saving, 'Sending…', 'Send for approval');
  if (approval) {
    return (
      <ActionBar status={status ?? (hasPhoto ? null : <span className="text-muted">Add at least one photo first.</span>)}>
        <Button type="submit" disabled={saving || !hasPhoto} onClick={() => onIntent(undefined, false)}>
          {sending}
        </Button>
        {isNew ? (
          <Button type="submit" variant="outline" className={BAR_SECOND} disabled={saving || !hasPhoto} onClick={() => onIntent(undefined, true)}>
            Send and add another
          </Button>
        ) : null}
        <CancelButton onClick={onCancel} disabled={saving} />
      </ActionBar>
    );
  }
  return (
    <ActionBar status={status ?? unsaved}>
      <Button type="submit" disabled={saving} onClick={() => onIntent(publish || (isNew && hasPhoto) ? 'PUBLISHED' : forPhotos ? 'PENDING_MEDIA' : undefined, false)}>
        {saving ? (
          label
        ) : forPhotos ? (
          'Save without photos'
        ) : publish ? (
          'Save and publish'
        ) : (
          label
        )}
      </Button>
      {isNew ? (
        <Button type="submit" variant="outline" className={BAR_SECOND} disabled={saving} onClick={() => onIntent(undefined, true)}>
          Save and add another
        </Button>
      ) : publish ? (
        <Button type="submit" variant="outline" className={BAR_SECOND} disabled={saving} onClick={() => onIntent(undefined, false)}>
          Save for later
        </Button>
      ) : null}
      <CancelButton onClick={onCancel} disabled={saving} />
    </ActionBar>
  );
}
