'use client';

// The parts every product form shares: core details, standard furniture details and search tags. NO PRICE FIELD EXISTS HERE
// (the Graphics forms use this file): pricing lives in product-form.tsx only.
//
// Typing performance: inputs are uncontrolled (`register`), and anything that has to react to a value or an error does so in
// its own small component, so a keystroke never re-renders the form.

import { memo, useContext, useState } from 'react';
import { Controller, useFieldArray, useFormContext, useFormState } from 'react-hook-form';
import { ChevronDown, Plus, Trash2 } from 'lucide-react';
import { ChipInput } from '@/components/chip-input';
import { TagChipPicker } from '@/components/tag-chip-picker';
import { Button } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/form';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { ASSEMBLY_OPTIONS, AVAILABILITY_OPTIONS, SPEC_FIELDS, type SpecKey } from '@/lib/specs';
import type { ProductMediaInput } from '@/lib/validation/product';
import { BRANDS, type Brand } from '@/lib/types';
import { cn } from '@/lib/utils';
import { AutoSkuContext } from './use-auto-sku';

export type Details = {
  name: string;
  brand: Brand;
  categories: string[];
  description: string;
  specs: NonNullable<ProductMediaInput['specs']>;
};

type EntryValues = Details & { sku_code?: string; tags?: string[]; specs: Record<SpecKey, string> & { extra: { key: string; value: string }[] } };

// Two to a row: the chair's own size (dimensions, seat height) sits apart from the carton's (box dimensions).
const MAIN_SPECS: SpecKey[] = ['moq', 'packing', 'frame_material', 'finish', 'dimensions', 'seat_height', 'box_dimensions', 'warranty'];
const MORE_SPECS: SpecKey[] = ['leg_base', 'weight', 'care', 'manufacturer'];
const SPEC = Object.fromEntries(SPEC_FIELDS.map((f) => [f.key, f])) as Record<SpecKey, (typeof SPEC_FIELDS)[number]>;

/** The one surface a product form sits on: its sections are split by hairlines, not boxed one inside another. */
export function EntryPanel({ children }: { children: React.ReactNode }) {
  return <div className="divide-y divide-line rounded-panel border border-line bg-surface">{children}</div>;
}

export function EntrySection({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-5 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** One field's error message. Re-renders only its own component, and only when that field's validity changes. */
export function useFieldError(name: string): string | undefined {
  const { control, getFieldState } = useFormContext();
  const state = useFormState({ control, name });
  return getFieldState(name, state).error?.message;
}

/** One-tap choice, backed by real radio buttons (arrow keys and screen readers work, nothing re-renders). */
export function PillRadio({ label, className, ...props }: React.ComponentProps<'input'> & { label: React.ReactNode }) {
  return (
    <label
      className={cn(
        'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-tint has-[:checked]:border-primary/45 has-[:checked]:bg-primary/[0.1] has-[:checked]:font-semibold has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary',
        className,
      )}
    >
      <input type="radio" className="sr-only" {...props} />
      {label}
    </label>
  );
}

function NameField({ autoFocus }: { autoFocus?: boolean }) {
  const { register } = useFormContext<EntryValues>();
  const sku = useContext(AutoSkuContext);
  const error = useFieldError('name');
  return (
    <Field label="Product name" htmlFor="name" error={error}>
      <Input id="name" maxLength={200} autoFocus={autoFocus} autoComplete="off" className="h-13 text-lg font-semibold" aria-invalid={!!error} {...register('name', { onBlur: sku?.product })} />
    </Field>
  );
}

function BrandPills() {
  const { register } = useFormContext<EntryValues>();
  const sku = useContext(AutoSkuContext);
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="text-[13px] font-semibold text-ink-2">Brand</legend>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {BRANDS.map((b) => (
          <PillRadio key={b} value={b} label={formatBrandLabel(b)} {...register('brand', { onChange: sku?.product })} />
        ))}
      </div>
    </fieldset>
  );
}

function CategoryField({ suggestions }: { suggestions: string[] }) {
  const { control } = useFormContext<EntryValues>();
  const sku = useContext(AutoSkuContext);
  const error = useFieldError('categories');
  return (
    <Field label="Category" htmlFor="categories" error={error} hint="Press Enter after each. Add more than one if it fits.">
      <div>
        <Controller
          control={control}
          name="categories"
          render={({ field }) => (
            <ChipInput
              id="categories"
              value={field.value ?? []}
              onChange={(next) => {
                field.onChange(next);
                sku?.product();
              }}
              suggestions={suggestions}
              placeholder="Dining Chair"
              invalid={!!error}
            />
          )}
        />
      </div>
    </Field>
  );
}

function SkuField({ auto }: { auto: boolean }) {
  const { register } = useFormContext<EntryValues>();
  const sku = useContext(AutoSkuContext);
  const error = useFieldError('sku_code');
  return (
    <Field label="Product code" htmlFor="sku_code" error={error} hint={auto ? 'Filled from brand, category and name. Type to change it.' : 'Printed on stickers.'}>
      <Input id="sku_code" className="uppercase tabular-nums" autoCapitalize="characters" autoComplete="off" maxLength={40} aria-invalid={!!error} {...register('sku_code', { onBlur: sku?.product })} />
    </Field>
  );
}

/** Name, brand, category and SKU. `children` follow them (the full form puts pricing there; nothing else does). */
export const CoreFields = memo(function CoreFields({
  categorySuggestions,
  autoFocus,
  sku,
  autoSku = false,
  children,
}: {
  categorySuggestions: string[];
  autoFocus?: boolean;
  /** Show the SKU box (the price-free editor cannot change a code). */
  sku: boolean;
  autoSku?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <>
      <NameField autoFocus={autoFocus} />
      <BrandPills />
      <div className={cn('grid items-start gap-4', sku && 'sm:grid-cols-2')}>
        <CategoryField suggestions={categorySuggestions} />
        {sku ? <SkuField auto={autoSku} /> : null}
      </div>
      {children}
    </>
  );
});

function SpecInput({ field }: { field: SpecKey }) {
  const { register } = useFormContext<EntryValues>();
  const name = `specs.${field}` as const;
  const error = useFieldError(name);
  const spec = SPEC[field];
  return (
    <Field label={spec.label} htmlFor={`spec-${field}`} error={error}>
      <Input id={`spec-${field}`} placeholder={spec.placeholder} maxLength={spec.max} aria-invalid={!!error} {...register(name)} />
    </Field>
  );
}

/** A spec with a fixed list of answers, or none. */
function SpecChoice({ field, options }: { field: 'availability' | 'assembly'; options: readonly string[] }) {
  const { register } = useFormContext<EntryValues>();
  const name = `specs.${field}` as const;
  const error = useFieldError(name);
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="text-[13px] font-semibold text-ink-2">{SPEC[field].label}</legend>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {options.map((o) => (
          <PillRadio key={o} value={o} label={o} {...register(name)} />
        ))}
        <PillRadio value="" label="Not set" {...register(name)} />
      </div>
      {error ? <p className="text-xs font-medium text-danger">{error}</p> : null}
    </fieldset>
  );
}

function CustomDetail({ index, onRemove }: { index: number; onRemove: (index: number) => void }) {
  const { register } = useFormContext<EntryValues>();
  const keyError = useFieldError(`specs.extra.${index}.key`);
  const valueError = useFieldError(`specs.extra.${index}.value`);
  const error = keyError ?? valueError;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <Input aria-label={`Detail ${index + 1} heading`} placeholder="Load capacity" maxLength={60} className="min-w-0 flex-1" aria-invalid={!!keyError} {...register(`specs.extra.${index}.key`)} />
        <Input aria-label={`Detail ${index + 1} value`} placeholder="120 kg" maxLength={300} className="min-w-0 flex-1" aria-invalid={!!valueError} {...register(`specs.extra.${index}.value`)} />
        <Button variant="ghost" size="icon" aria-label={`Remove detail ${index + 1}`} onClick={() => onRemove(index)}>
          <Trash2 />
        </Button>
      </div>
      {error ? <p className="text-xs font-medium text-danger">{error}</p> : null}
    </div>
  );
}

function CustomDetails() {
  const { control } = useFormContext<EntryValues>();
  const { fields, append, remove } = useFieldArray({ control, name: 'specs.extra' });
  return (
    <div className="flex flex-col gap-3">
      {fields.map((f, i) => (
        <CustomDetail key={f.id} index={i} onRemove={remove} />
      ))}
      {fields.length < 20 ? (
        <Button variant="outline" className="self-start" onClick={() => append({ key: '', value: '' })}>
          <Plus /> Add custom detail
        </Button>
      ) : null}
    </div>
  );
}

/** The less common boxes, folded away unless one already has something in it or needs fixing. */
function MoreDetails({ filled, children }: { filled: boolean; children?: React.ReactNode }) {
  const { control, getValues } = useFormContext<EntryValues>();
  const [open, setOpen] = useState(() => filled || MORE_SPECS.some((k) => getValues(`specs.${k}`)));
  const { errors } = useFormState({ control, name: [...MORE_SPECS.map((k) => `specs.${k}` as const)] });
  const broken = MORE_SPECS.some((k) => errors.specs?.[k]);
  return (
    <details className="group" open={open || broken} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-semibold text-primary">
        <ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden />
        More details (leg type, weight, care, manufacturer)
      </summary>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        {MORE_SPECS.map((k) => (
          <SpecInput key={k} field={k} />
        ))}
        {children}
      </div>
    </details>
  );
}

/** Description and the standard furniture details, shown to every staff role, so never a price. */
export const DetailFields = memo(function DetailFields({ more, moreFilled = false, availability = true }: { more?: React.ReactNode; moreFilled?: boolean; /** False where the Stock section sets it. */ availability?: boolean }) {
  const { register } = useFormContext<EntryValues>();
  return (
    <>
      <Field label="Description" htmlFor="description">
        <Textarea id="description" rows={3} maxLength={4000} className="field-sizing-content max-h-60" {...register('description')} />
      </Field>
      {availability ? <SpecChoice field="availability" options={AVAILABILITY_OPTIONS} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        {MAIN_SPECS.map((k) => (
          <SpecInput key={k} field={k} />
        ))}
      </div>
      <SpecChoice field="assembly" options={ASSEMBLY_OPTIONS} />
      <CustomDetails />
      <MoreDetails filled={moreFilled}>{more}</MoreDetails>
      <p className="text-xs text-muted">Every staff member and dealer reads these, so never put a price here.</p>
    </>
  );
});

export const TagsField = memo(function TagsField() {
  const { control } = useFormContext<EntryValues>();
  return <Controller control={control} name="tags" render={({ field }) => <TagChipPicker value={field.value ?? []} onChange={field.onChange} />} />;
});
