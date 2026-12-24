'use client';

// One colour of a product: swatch, name, codes, photos, main-colour choice. Shared by all three product forms, so it holds NO
// price field (the full form passes its own through `Extra`). Memoized: typing in a colour re-renders nothing at all.

import { memo, useCallback, useContext, useState } from 'react';
import { Controller, useFormContext, useWatch } from 'react-hook-form';
import { Palette, Trash2 } from 'lucide-react';
import type { CompareVariant } from '@/components/products/product-photo-editor';
import { Input } from '@/components/ui/form';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { COLOR_PRESETS, presetByHex, presetByName, type ColorPreset } from '@/lib/color-presets';
import type { Brand } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useFieldError } from './details-fields';
import { AutoSkuContext } from './use-auto-sku';
import { VariantImages } from './variant-images';

const HEX = /^#[0-9A-Fa-f]{6}$/;
const boxLabel = 'text-xs font-semibold text-ink-2';
const iconButton = 'flex size-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-tint hover:text-ink';

/** The row of finish swatches, shared with "Add colour" on the price-free editor. */
export const PresetRow = memo(function PresetRow({ onPick }: { onPick: (preset: ColorPreset) => void }) {
  return (
    <div role="group" aria-label="Common finishes" className="flex flex-wrap gap-1">
      {COLOR_PRESETS.map((p) => (
        <button key={p.hex} type="button" title={p.name} aria-label={p.name} onClick={() => onPick(p)} className="flex size-11 items-center justify-center rounded-full hover:bg-tint">
          <span className="size-7 rounded-full border border-line-strong" style={{ background: p.hex }} />
        </button>
      ))}
    </div>
  );
});

function Swatch({ prefix, onHex }: { prefix: string; onHex: (hex: string) => void }) {
  const { control, setValue } = useFormContext();
  const hex = String(useWatch({ control, name: `${prefix}.color_hex` }) ?? '');
  return (
    <input
      type="color"
      aria-label="Select swatch colour"
      value={HEX.test(hex) ? hex : '#cccccc'}
      onChange={(e) => {
        const next = e.target.value.toUpperCase();
        setValue(`${prefix}.color_hex`, next, { shouldDirty: true });
        onHex(next);
      }}
      className="size-11 shrink-0 cursor-pointer rounded-full border border-line bg-surface p-1"
    />
  );
}

function HeroToggle({ prefix, onHero }: { prefix: string; onHero: (prefix: string) => void }) {
  const { control } = useFormContext();
  const isHero = !!useWatch({ control, name: `${prefix}.is_hero` });
  return (
    <label className={cn('inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-4 text-[13px] font-semibold', isHero ? 'border-gold bg-gold-soft text-gold-ink' : 'border-line text-ink-2 hover:bg-tint')}>
      <input type="radio" name="hero" checked={isHero} onChange={() => onHero(prefix)} className="size-4 accent-[var(--primary)]" />
      Main colour (card photo)
    </label>
  );
}

/** Photos need both codes (they name the storage folder), so this is the one part that follows them as they change. */
function Photos({
  prefix,
  fixed,
  watermark,
  signedUrls,
  onUploaded,
  compareKey,
  onPreviewUrl,
  onPendingHeroUrl,
  getCompareVariants,
}: {
  prefix: string;
  fixed?: { sku: string; variantSku: string };
  watermark: boolean;
  signedUrls: Record<string, string>;
  onUploaded: (path: string) => void;
  compareKey?: string;
  onPreviewUrl?: (path: string, url: string) => void;
  onPendingHeroUrl?: (key: string, url: string | null) => void;
  getCompareVariants?: (excludeKey: string) => CompareVariant[];
}) {
  const { control } = useFormContext();
  const [sku, variantSku, brand, isHero] = useWatch({ control, name: ['sku_code', `${prefix}.variant_sku`, 'brand', `${prefix}.is_hero`] });
  const code = (fixed?.sku ?? String(sku ?? '')).trim().toUpperCase();
  const handlePending = useCallback(
    (url: string | null) => {
      if (compareKey && onPendingHeroUrl) onPendingHeroUrl(compareKey, url);
    },
    [compareKey, onPendingHeroUrl],
  );
  const handleCompare = useCallback(
    () => (compareKey && getCompareVariants ? getCompareVariants(compareKey) : []),
    [compareKey, getCompareVariants],
  );
  return (
    <Controller
      control={control}
      name={`${prefix}.images`}
      render={({ field }) => (
        <VariantImages
          paths={field.value ?? []}
          isHero={!!isHero}
          onChange={field.onChange}
          signedUrls={signedUrls}
          skuCode={code}
          variantSku={(fixed?.variantSku ?? String(variantSku ?? '')).trim().toUpperCase()}
          watermarkText={watermark ? `${formatBrandLabel(brand as Brand)} · ${code}` : null}
          onUploaded={onUploaded}
          onPreviewUrl={onPreviewUrl}
          onPendingHeroUrl={compareKey && onPendingHeroUrl ? handlePending : undefined}
          getCompareVariants={compareKey && getCompareVariants ? handleCompare : undefined}
        />
      )}
    />
  );
}

export type ColourCardProps = {
  /** Where this colour's values live in the form, e.g. `variants.0`. */
  prefix: string;
  index: number;
  signedUrls: Record<string, string>;
  watermark: boolean;
  onHero: (prefix: string) => void;
  onUploaded: (path: string) => void;
  onRemove?: (index: number) => void;
  /** Stable key identifying this colour variant for sibling photo-compare. */
  compareKey?: string;
  onPreviewUrl?: (path: string, url: string) => void;
  onPendingHeroUrl?: (key: string, url: string | null) => void;
  getCompareVariants?: (excludeKey: string) => CompareVariant[];
  /** A saved colour on the price-free editor: its codes cannot change. */
  fixed?: { sku: string; variantSku: string };
  hiddenColour?: boolean;
  /** Extra controls under the photos (availability, and the full form's own fields). */
  Extra?: React.ComponentType<{ prefix: string }>;
};

export const ColourCard = memo(function ColourCard({ prefix, index, signedUrls, watermark, onHero, onUploaded, onRemove, compareKey, onPreviewUrl, onPendingHeroUrl, getCompareVariants, fixed, hiddenColour, Extra }: ColourCardProps) {
  const { register, getValues, setValue } = useFormContext();
  const sku = useContext(AutoSkuContext);
  const [palette, setPalette] = useState(false);
  const nameError = useFieldError(`${prefix}.color_name`);
  const skuError = useFieldError(`${prefix}.variant_sku`);
  const hexError = useFieldError(`${prefix}.color_hex`);
  const error = nameError ?? skuError ?? hexError;
  const text = (field: string) => String(getValues(`${prefix}.${field}`) ?? '');
  const set = (field: string, value: string) => setValue(`${prefix}.${field}`, value, { shouldDirty: true });

  // Two-way sync with the common finishes. A hand-picked shade or a hand-typed name is never overwritten.
  const fromName = () => {
    const preset = presetByName(text('color_name'));
    const hex = text('color_hex');
    if (preset && (!hex || presetByHex(hex))) set('color_hex', preset.hex);
  };
  const nameFree = () => !text('color_name').trim() || !!presetByName(text('color_name'));
  const fromHex = (hex: string) => {
    const preset = presetByHex(hex);
    if (!preset || !nameFree()) return;
    set('color_name', preset.name);
    sku?.colour(prefix);
  };

  return (
    <fieldset className="flex min-w-0 flex-col gap-3 py-5 first:pt-0 last:pb-0">
      <legend className="sr-only">Colour {index + 1}</legend>
      <div className="flex flex-wrap items-end gap-2 md:flex-nowrap">
        <Swatch prefix={prefix} onHex={fromHex} />
        <label className="flex min-w-0 flex-1 flex-col gap-1">
          <span className={boxLabel}>Colour name</span>
          <Input
            aria-label={`Colour ${index + 1} name`}
            placeholder="Walnut"
            maxLength={60}
            autoComplete="off"
            className="font-semibold"
            aria-invalid={!!nameError}
            {...register(`${prefix}.color_name`, { onChange: fromName, onBlur: () => sku?.colour(prefix) })}
          />
        </label>
        <div className="order-last flex w-full min-w-0 items-end gap-2 md:order-none md:w-auto">
          <label className="flex min-w-0 flex-1 flex-col gap-1 md:w-48 md:flex-none">
            <span className={boxLabel}>Colour code</span>
            {fixed ? (
              <span className="flex min-h-11 items-center truncate text-[13px] text-ink-2 tabular-nums">{fixed.variantSku}</span>
            ) : (
              <Input
                aria-label={`Colour ${index + 1} code`}
                placeholder="From the name"
                maxLength={50}
                autoCapitalize="characters"
                autoComplete="off"
                className="px-3 text-[13px] uppercase tabular-nums"
                aria-invalid={!!skuError}
                {...register(`${prefix}.variant_sku`)}
              />
            )}
          </label>
          <label className="flex shrink-0 flex-col gap-1">
            <span className={boxLabel}>Shade (#)</span>
            <Input
              aria-label={`Colour ${index + 1} shade value`}
              placeholder="#5C3A21"
              maxLength={7}
              autoComplete="off"
              className="w-24 rounded-full px-2.5 text-[13px] uppercase tabular-nums"
              aria-invalid={!!hexError}
              {...register(`${prefix}.color_hex`, { onChange: (e) => fromHex(e.target.value) })}
            />
          </label>
          <button type="button" aria-label="Common finishes" aria-expanded={palette} onClick={() => setPalette((p) => !p)} className={cn(iconButton, palette && 'bg-tint text-ink')}>
            <Palette className="size-4.5" aria-hidden />
          </button>
        </div>
        {onRemove ? (
          <button type="button" aria-label={`Remove colour ${index + 1}`} onClick={() => onRemove(index)} className={cn(iconButton, 'hover:text-danger')}>
            <Trash2 className="size-4.5" aria-hidden />
          </button>
        ) : null}
      </div>
      {palette ? (
        <PresetRow
          onPick={(p) => {
            if (nameFree()) set('color_name', p.name);
            set('color_hex', p.hex);
            sku?.colour(prefix);
            setPalette(false);
          }}
        />
      ) : null}
      {error ? <p className="text-xs font-medium text-danger">{error}</p> : null}
      {hiddenColour ? <p className="text-xs font-medium text-muted">Hidden colour: staff do not see it.</p> : null}
      <Photos
        prefix={prefix}
        fixed={fixed}
        watermark={watermark}
        signedUrls={signedUrls}
        onUploaded={onUploaded}
        compareKey={compareKey}
        onPreviewUrl={onPreviewUrl}
        onPendingHeroUrl={onPendingHeroUrl}
        getCompareVariants={getCompareVariants}
      />
      <div className="flex flex-wrap items-center gap-3">
        <HeroToggle prefix={prefix} onHero={onHero} />
        {Extra ? <Extra prefix={prefix} /> : null}
      </div>
    </fieldset>
  );
});
