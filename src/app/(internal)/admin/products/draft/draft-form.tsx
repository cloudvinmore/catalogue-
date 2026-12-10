'use client';

import { useCallback, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { FormProvider, useFieldArray, useForm } from 'react-hook-form';
import { Plus } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/form';
import { emptySpecs, productDraftSchema } from '@/lib/validation/product';
import { createProductDraft, discardUploads } from '../actions';
import { ActionBar, CancelButton } from '../action-bar';
import { ColourCard } from '../colour-card';
import { CoreFields, DetailFields, EntryPanel, EntrySection, type Details } from '../details-fields';
import { AutoSkuContext, useAutoSku } from '../use-auto-sku';

type Colour = { variant_sku: string; color_name: string; color_hex: string; images: string[]; is_hero: boolean };
type Values = Details & { sku_code: string; variants: Colour[] };

const newColour = (is_hero: boolean): Colour => ({ variant_sku: '', color_name: '', color_hex: '#8B5A2B', images: [], is_hero });

/**
 * Graphics' new product: photos and details first. Nothing here asks for or shows a price; a manager adds MRP, DP and GST on
 * the Pending page before it can go live.
 */
export function DraftForm({ categorySuggestions }: { categorySuggestions: string[] }) {
  // "Send & add another" remounts the editor with the same brand and category.
  const [round, setRound] = useState(0);
  const [seed, setSeed] = useState<Pick<Values, 'brand' | 'categories'>>({ brand: 'WESTLA', categories: [] });
  return (
    <DraftEditor
      key={round}
      categorySuggestions={categorySuggestions}
      seed={seed}
      onAnother={(next) => {
        setSeed(next);
        setRound((r) => r + 1);
        window.scrollTo({ top: 0 });
      }}
    />
  );
}

function DraftEditor({
  categorySuggestions,
  seed,
  onAnother,
}: {
  categorySuggestions: string[];
  seed: Pick<Values, 'brand' | 'categories'>;
  onAnother: (seed: Pick<Values, 'brand' | 'categories'>) => void;
}) {
  const router = useRouter();
  const [saving, startSave] = useTransition();
  const [watermark, setWatermark] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const uploaded = useRef<string[]>([]);
  const again = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);

  const form = useForm<Values>({
    defaultValues: { sku_code: '', name: '', description: '', specs: emptySpecs(), variants: [newColour(true)], ...seed },
  });
  const { control, getValues, setValue } = form;
  const variants = useFieldArray({ control, name: 'variants', keyName: 'key' });
  const autoSku = useAutoSku(form, { product: true });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (formRef.current?.querySelector('[data-uploading]')) return setError('Photos are still uploading. Send again in a moment.');
    const { sku_code, name, brand, categories, description, specs, variants: colours } = getValues();
    const another = again.current;
    const parsed = productDraftSchema.safeParse({
      sku_code,
      name,
      brand,
      categories,
      description,
      specs,
      variants: colours.map((c) => ({ variant_sku: c.variant_sku, color_name: c.color_name, color_hex: c.color_hex, images: c.images, is_hero: c.is_hero })),
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const row = issue.path[0] === 'variants' && typeof issue.path[1] === 'number' ? `Colour ${issue.path[1] + 1}: ` : '';
      return setError(`${row}${issue.path[0] === 'sku_code' ? 'SKU code: ' : ''}${issue.message}`);
    }
    startSave(async () => {
      try {
        const res = await createProductDraft(parsed.data);
        if (!res.ok) return setError(res.error);
        uploaded.current = [];
        refreshPendingCounts();
        if (another) {
          showFlash(`Sent ${parsed.data.name} for pricing`);
          return onAnother({ brand, categories });
        }
        showFlash('Sent for pricing');
        router.push('/pending?tab=mine');
      } catch {
        setError('That did not save. Check the connection and try again.');
      }
    });
  }

  async function cancel() {
    if (uploaded.current.length) await discardUploads(uploaded.current);
    router.push('/admin/products');
  }

  const setHero = useCallback(
    (prefix: string) => {
      getValues('variants').forEach((_, i) => setValue(`variants.${i}.is_hero`, prefix === `variants.${i}`));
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
    uploaded.current.push(path);
  }, []);

  return (
    <FormProvider {...form}>
      <AutoSkuContext.Provider value={autoSku}>
        <form ref={formRef} onSubmit={submit} className="fast-entry flex flex-col gap-4 pb-28" noValidate>
          <EntryPanel>
            <EntrySection title="Product">
              <CoreFields categorySuggestions={categorySuggestions} sku autoSku autoFocus />
            </EntrySection>

            <EntrySection title="Colours and photos" aside={<Checkbox label="Stamp brand and SKU on new photos" checked={watermark} onChange={(e) => setWatermark(e.target.checked)} />}>
              <div className="divide-y divide-line">
                {variants.fields.map((field, i) => (
                  <ColourCard
                    key={field.key}
                    prefix={`variants.${i}`}
                    index={i}
                    signedUrls={NO_URLS}
                    watermark={watermark}
                    onHero={setHero}
                    onUploaded={onUploaded}
                    onRemove={variants.fields.length > 1 ? removeColour : undefined}
                  />
                ))}
              </div>
              <Button variant="outline" className="self-start" disabled={variants.fields.length >= 30} onClick={() => variants.append(newColour(false))}>
                <Plus /> Add colour
              </Button>
            </EntrySection>

            <EntrySection title="Details">
              <DetailFields />
            </EntrySection>
          </EntryPanel>
          <p className="px-1 text-sm text-muted">A manager adds the prices and publishes it. Until then it is not in the catalogue.</p>

          <ActionBar status={error ? <span className="text-danger">{error}</span> : null}>
            <Button type="submit" disabled={saving} onClick={() => (again.current = false)}>
              {saving ? 'Sending…' : 'Send for pricing'}
            </Button>
            <Button type="submit" variant="outline" disabled={saving} onClick={() => (again.current = true)}>
              <span className="sm:hidden">Send + new</span>
              <span className="max-sm:hidden">Send &amp; add another</span>
            </Button>
            <CancelButton onClick={cancel} disabled={saving} />
          </ActionBar>
        </form>
      </AutoSkuContext.Provider>
    </FormProvider>
  );
}

const NO_URLS: Record<string, string> = {};
