'use client';

import { Plus, Trash2 } from 'lucide-react';
import { ChipInput } from '@/components/chip-input';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { AVAILABILITY_OPTIONS, SPEC_FIELDS } from '@/lib/specs';
import type { ProductMediaInput } from '@/lib/validation/product';
import { BRANDS, type Brand } from '@/lib/types';

export type Details = {
  name: string;
  brand: Brand;
  categories: string[];
  description: string;
  specs: NonNullable<ProductMediaInput['specs']>;
};

/**
 * Name, brand, categories, description and specifications: what Graphics may write on a product. No price field exists here.
 * `children` sits before the name (the SKU box of a new draft).
 */
export function DetailsFields({
  value,
  onChange,
  categorySuggestions,
  children,
}: {
  value: Details;
  onChange: (patch: Partial<Details>) => void;
  categorySuggestions: string[];
  children?: React.ReactNode;
}) {
  const spec = value.specs;
  const extra = spec.extra ?? [];
  const setExtra = (next: typeof extra) => onChange({ specs: { ...spec, extra: next } });

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Product</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          {children}
          <Field label="Product name" htmlFor="name">
            <Input id="name" maxLength={200} value={value.name} onChange={(e) => onChange({ name: e.target.value })} />
          </Field>
          <Field label="Brand" htmlFor="brand">
            <Select id="brand" value={value.brand} onChange={(e) => onChange({ brand: e.target.value as Brand })}>
              {BRANDS.map((b) => (
                <option key={b} value={b}>
                  {formatBrandLabel(b)}
                  {b === 'GENERAL' ? ' (agency brands)' : ''}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Categories" htmlFor="categories" className="sm:col-span-2" hint="Press Enter after each one.">
            <div>
              <ChipInput id="categories" value={value.categories} onChange={(categories) => onChange({ categories })} suggestions={categorySuggestions} placeholder="Dining Chair, Armless Chair" />
            </div>
          </Field>
          <Field label="Description" htmlFor="description" className="sm:col-span-2">
            <Textarea id="description" rows={4} maxLength={4000} value={value.description} onChange={(e) => onChange({ description: e.target.value })} />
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
            <Field key={f.key} label={f.label} htmlFor={`spec-${f.key}`}>
              {f.key === 'availability' ? (
                <Select id={`spec-${f.key}`} value={spec.availability ?? ''} onChange={(e) => onChange({ specs: { ...spec, availability: e.target.value as Details['specs']['availability'] } })}>
                  <option value="">Not set</option>
                  {AVAILABILITY_OPTIONS.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input id={`spec-${f.key}`} placeholder={f.placeholder} maxLength={f.max} value={spec[f.key] ?? ''} onChange={(e) => onChange({ specs: { ...spec, [f.key]: e.target.value } })} />
              )}
            </Field>
          ))}
          <div className="flex flex-col gap-3 sm:col-span-2">
            <p className="text-sm font-medium">
              More details <span className="font-normal text-muted">(optional, e.g. seat height, load capacity)</span>
            </p>
            {extra.map((d, i) => (
              <div key={i} className="flex items-end gap-2">
                <Field label="Detail" htmlFor={`extra-key-${i}`} className="min-w-0 flex-1">
                  <Input id={`extra-key-${i}`} maxLength={60} value={d.key} onChange={(e) => setExtra(extra.map((x, n) => (n === i ? { ...x, key: e.target.value } : x)))} />
                </Field>
                <Field label="Value" htmlFor={`extra-value-${i}`} className="min-w-0 flex-1">
                  <Input id={`extra-value-${i}`} maxLength={300} value={d.value} onChange={(e) => setExtra(extra.map((x, n) => (n === i ? { ...x, value: e.target.value } : x)))} />
                </Field>
                <Button variant="ghost" size="icon" aria-label={`Remove detail ${i + 1}`} onClick={() => setExtra(extra.filter((_, n) => n !== i))}>
                  <Trash2 />
                </Button>
              </div>
            ))}
            {extra.length < 20 ? (
              <Button variant="outline" size="sm" className="self-start" onClick={() => setExtra([...extra, { key: '', value: '' }])}>
                <Plus /> Add detail
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>
    </>
  );
}
