'use client';

import { createContext, useMemo, useRef } from 'react';
import type { FieldValues, UseFormReturn } from 'react-hook-form';
import { suggestColourSku, suggestProductSku } from '@/lib/sku-suggest';

export type AutoSku = {
  /** After the name, brand or category changed. */
  product: () => void;
  /** After one colour's name changed. */
  colour: (prefix: string) => void;
};

export const AutoSkuContext = createContext<AutoSku | null>(null);

/**
 * Fills SKU boxes from what has been typed, without re-rendering anything (reads and writes through the form). It only ever
 * fills an empty box or replaces its own earlier suggestion. `product: false` for a saved product: its code is on stickers.
 */
export function useAutoSku<T extends FieldValues, C, O extends FieldValues>(form: UseFormReturn<T, C, O>, { product }: { product: boolean }): AutoSku {
  const lastProduct = useRef('');
  const ownColours = useRef(new Set<string>());

  return useMemo(() => {
    const f = form as unknown as UseFormReturn<FieldValues>;
    const text = (name: string) => String(f.getValues(name) ?? '');

    const colour = (prefix: string) => {
      const current = text(`${prefix}.variant_sku`);
      if (current && !ownColours.current.has(current)) return;
      const next = suggestColourSku(text('sku_code'), text(`${prefix}.color_name`));
      if (next === current) return;
      if (next) ownColours.current.add(next);
      f.setValue(`${prefix}.variant_sku`, next, { shouldDirty: true });
    };

    return {
      colour,
      product: () => {
        const current = text('sku_code');
        if (product && (!current || current === lastProduct.current)) {
          const next = suggestProductSku(f.getValues('brand'), f.getValues('categories')?.[0], text('name'));
          if (next !== current) {
            lastProduct.current = next;
            f.setValue('sku_code', next, { shouldDirty: true });
          }
        }
        (f.getValues('variants') ?? []).forEach((_: unknown, i: number) => colour(`variants.${i}`));
      },
    };
  }, [form, product]);
}
