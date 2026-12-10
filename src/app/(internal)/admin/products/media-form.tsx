'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Plus } from 'lucide-react';
import { ChipInput } from '@/components/chip-input';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox, Field, Input } from '@/components/ui/form';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import type { ActionResult } from '@/lib/utils';
import { useBusyLabel } from '@/lib/use-slow-status';
import { addProductColour, confirmProductMedia, discardUploads, resubmitProductDraft, saveProductMedia } from './actions';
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
 * The price-free editor (Graphics, and anyone opening a product that is waiting for photos): photos, colours (names, swatches,
 * new ones), main colour, name, brand, categories, tags, description and specifications. It never receives a price, and saves
 * through database functions that can change nothing else.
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
  backHref = '/admin/products',
}: {
  productId: string;
  skuCode: string;
  initial: Details;
  tags?: string[];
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
  const [picked, setHero] = useState(() => variants.find((v) => v.is_hero)?.id ?? '');
  // A first colour added from this screen arrives after mount, already the main one in the database.
  const hero = picked || (variants.find((v) => v.is_hero)?.id ?? '');
  const [watermark, setWatermark] = useState(false);
  const [tags, setTags] = useState(storedTags);
  /** Names and swatches typed over the stored ones, by colour id. */
  const [colours, setColours] = useState<Record<string, { name: string; hex: string }>>({});
  const colourOf = (v: MediaVariant) => colours[v.id] ?? { name: v.color_name, hex: v.color_hex ?? '' };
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
          // Tags and colour names travel only when changed.
          ...(JSON.stringify(tags) === JSON.stringify(storedTags) ? {} : { tags }),
          variants: variants.map((v) => {
            const c = colourOf(v);
            const renamed = c.name !== v.color_name || c.hex !== (v.color_hex ?? '');
            return { id: v.id, images: images[v.id] ?? [], is_hero: v.id === hero, ...(renamed ? { color_name: c.name, color_hex: c.hex } : {}) };
          }),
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
          {variants.length === 0 ? <Alert>This product has no colours yet. Add one below.</Alert> : null}
          {variants.map((v) => (
            <fieldset key={v.id} className="min-w-0 rounded-card border border-line p-3">
              <legend className="flex max-w-full items-center gap-2 px-1 text-sm font-semibold">
                <span className="size-3.5 shrink-0 rounded-full border border-line" style={{ background: colourOf(v).hex || 'var(--tint)' }} />
                {colourOf(v).name}
                <span className="truncate font-normal text-muted">{v.variant_sku}</span>
                {v.is_active === false ? <span className="rounded-full bg-tint px-2 py-0.5 text-xs font-medium text-muted">Hidden colour</span> : null}
              </legend>
              <div className="mb-3 grid gap-3 sm:grid-cols-2">
                <Field label="Colour name" htmlFor={`colour-name-${v.id}`}>
                  <Input
                    id={`colour-name-${v.id}`}
                    maxLength={60}
                    value={colourOf(v).name}
                    onChange={(e) => {
                      touched();
                      setColours((all) => ({ ...all, [v.id]: { ...colourOf(v), name: e.target.value } }));
                    }}
                  />
                </Field>
                <Swatch
                  id={`colour-hex-${v.id}`}
                  value={colourOf(v).hex}
                  onChange={(hex) => {
                    touched();
                    setColours((all) => ({ ...all, [v.id]: { ...colourOf(v), hex } }));
                  }}
                />
              </div>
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
          <AddColour productId={productId} skuCode={skuCode} />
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

      <Card>
        <CardHeader>
          <CardTitle>Search tags</CardTitle>
          <p className="text-sm text-muted">Optional words staff may search for, e.g. teak, bestseller. Press Enter after each one.</p>
        </CardHeader>
        <CardContent>
          <ChipInput
            id="tags"
            value={tags}
            onChange={(next) => {
              touched();
              setTags(next);
            }}
            placeholder="teak, bestseller"
          />
        </CardContent>
      </Card>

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

/** A swatch: the picker and its #RRGGBB code. */
function Swatch({ id, value, onChange }: { id: string; value: string; onChange: (hex: string) => void }) {
  return (
    <Field label="Swatch" htmlFor={id}>
      <div className="flex gap-2">
        <input
          type="color"
          aria-label="Pick swatch colour"
          value={/^#[0-9A-Fa-f]{6}$/.test(value) ? value : '#cccccc'}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="h-11 w-12 shrink-0 cursor-pointer rounded-field border border-line bg-surface p-1"
        />
        <Input id={id} value={value} maxLength={7} placeholder="#8B5A2B" onChange={(e) => onChange(e.target.value)} className="uppercase" />
      </div>
    </Field>
  );
}

/**
 * Adds a colour on its own, straight away (its photos are uploaded once it exists). Not a nested form: it sits inside the
 * editor's form, so its button is a plain one and Enter in its boxes adds the colour instead of saving the product.
 */
function AddColour({ productId, skuCode }: { productId: string; skuCode: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [adding, startAdd] = useTransition();
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [hex, setHex] = useState('');
  const [error, setError] = useState<string | null>(null);

  function add() {
    if (adding) return;
    setError(null);
    startAdd(async () => {
      try {
        const res = await addProductColour({ product_id: productId, variant_sku: sku, color_name: name, color_hex: hex });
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

  if (!open) {
    return (
      <Button variant="outline" size="sm" className="self-start" onClick={() => setOpen(true)}>
        <Plus aria-hidden /> Add colour
      </Button>
    );
  }
  return (
    <div
      className="flex flex-col gap-3 rounded-card border border-dashed border-line-strong p-3"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
          e.preventDefault();
          add();
        }
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Colour SKU" htmlFor="new-colour-sku">
          <Input id="new-colour-sku" maxLength={50} value={sku} placeholder={`${skuCode}-WAL`} onChange={(e) => setSku(e.target.value)} className="uppercase" />
        </Field>
        <Field label="Colour name" htmlFor="new-colour-name">
          <Input id="new-colour-name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Swatch id="new-colour-hex" value={hex} onChange={setHex} />
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={add} disabled={adding || !sku.trim() || !name.trim()}>
          {adding ? 'Adding…' : 'Add this colour'}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)} disabled={adding}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
