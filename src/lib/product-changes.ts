// What a change request asks for, worked out the same way by the form that sends it and the screen that reviews it
// (migration 039). Client-safe: it only compares values the caller already holds.

import { formatBrandLabel } from '@/lib/catalogue-shared';
import { formatINR } from '@/lib/money';
import { specRows } from '@/lib/specs';
import type { Brand } from '@/lib/types';
import { specsFromJson, specsToJson, type ProductChangesInput, type ProductData } from '@/lib/validation/product';

/** product_update_requests.proposed_changes: specs stored flat, only the keys that change. */
export type ProposedChanges = {
  name?: string;
  brand?: Brand;
  categories?: string[];
  tags?: string[];
  description?: string;
  specs?: Record<string, string>;
  mrp_price?: number;
  dp_price?: number;
  gst_rate?: number;
  variant_deltas?: { variant_id: string; price_delta: number }[];
};

type Current = {
  name: string;
  brand: Brand;
  categories: string[];
  tags: string[];
  description: string | null;
  specs: Record<string, unknown> | null;
  mrp_price: number | string;
  dp_price: number | string;
  gst_rate: number | string;
  variants: { id: string; color_name: string; price_delta: number | string }[];
};

/** The sender's side: since 042 a person who may not price holds no current figures (null). */
type SenderCurrent = Omit<Current, 'mrp_price' | 'dp_price' | 'gst_rate' | 'variants'> & {
  mrp_price: number | string | null;
  dp_price: number | string | null;
  /** Null where the GST rate is hidden too (a media-only sender): then only a rate picked in the form is a change. */
  gst_rate: number | string | null;
  variants: { id: string; price_delta: number | string | null }[];
};

type Edited = {
  name: string;
  brand: Brand;
  categories: string[];
  tags: string[];
  description: string;
  specs: ProductChangesInput['specs'];
  mrp_price: number;
  dp_price: number;
  gst_rate: number;
  deltas: Record<string, number>;
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sorted = (o: Record<string, string>) => Object.entries(o).sort(([a], [b]) => a.localeCompare(b));
const flat = (specs: ProductChangesInput['specs']) => specsToJson(specs as ProductData['specs']);

/** A blank box asks for nothing; where the current figure is hidden, anything typed is a change. */
const asks = (next: number | undefined, current: number | string | null): next is number =>
  Number.isFinite(next) && (current === null || next !== Number(current));

/** Only what differs from the product as it stands. */
export function changedFields(current: SenderCurrent, edited: Edited): ProductChangesInput {
  const out: ProductChangesInput = {};
  if (edited.name.trim() !== current.name) out.name = edited.name;
  if (edited.brand !== current.brand) out.brand = edited.brand;
  if (!same(edited.categories, current.categories)) out.categories = edited.categories;
  if (!same(edited.tags, current.tags)) out.tags = edited.tags;
  if (edited.description.trim() !== (current.description ?? '').trim()) out.description = edited.description;
  const specs = { ...edited.specs, extra: (edited.specs?.extra ?? []).filter((d) => d.key.trim() || d.value.trim()) };
  if (!same(sorted(flat(specs)), sorted(flat(specsFromJson(current.specs))))) out.specs = specs;
  if (asks(edited.mrp_price, current.mrp_price)) out.mrp_price = edited.mrp_price;
  if (asks(edited.dp_price, current.dp_price)) out.dp_price = edited.dp_price;
  if (asks(edited.gst_rate, current.gst_rate)) out.gst_rate = edited.gst_rate;
  const deltas = current.variants.flatMap((v) => {
    const next = edited.deltas[v.id];
    return asks(next, v.price_delta) ? [{ variant_id: v.id, price_delta: next }] : [];
  });
  if (deltas.length) out.variant_deltas = deltas;
  return out;
}

export type ChangeRow = { key: string; label: string; before: string; after: string };

const money = (n: number | string) => formatINR(Number(n));
const text = (v: string | null | undefined) => v?.trim() || 'None';
const list = (v: string[]) => v.join(', ') || 'None';

/** "Before → after" for every value a request would change; a value that already matches is left out. */
export function changeRows(current: Current, proposed: ProposedChanges): ChangeRow[] {
  const rows: ChangeRow[] = [];
  const add = (key: string, label: string, before: string, after: string) => {
    if (before !== after) rows.push({ key, label, before, after });
  };
  if (proposed.mrp_price !== undefined) add('mrp_price', 'MRP (incl. GST)', money(current.mrp_price), money(proposed.mrp_price));
  if (proposed.dp_price !== undefined) add('dp_price', 'DP (+ GST)', money(current.dp_price), money(proposed.dp_price));
  if (proposed.gst_rate !== undefined) add('gst_rate', 'GST %', `${Number(current.gst_rate)}%`, `${proposed.gst_rate}%`);
  for (const d of proposed.variant_deltas ?? []) {
    const colour = current.variants.find((v) => v.id === d.variant_id);
    add(d.variant_id, `${colour?.color_name ?? 'Colour'} price delta`, money(colour?.price_delta ?? 0), money(d.price_delta));
  }
  if (proposed.name !== undefined) add('name', 'Name', current.name, proposed.name.trim());
  if (proposed.brand !== undefined) add('brand', 'Brand', formatBrandLabel(current.brand), formatBrandLabel(proposed.brand));
  if (proposed.categories !== undefined) add('categories', 'Categories', list(current.categories), list(proposed.categories));
  if (proposed.tags !== undefined) add('tags', 'Tags', list(current.tags), list(proposed.tags));
  if (proposed.description !== undefined) add('description', 'Description', text(current.description), text(proposed.description));
  if (proposed.specs !== undefined) {
    const before = new Map(specRows(current.specs).map((r) => [r.key, r]));
    const after = new Map(specRows(proposed.specs).map((r) => [r.key, r]));
    for (const key of new Set([...before.keys(), ...after.keys()])) {
      add(`specs.${key}`, after.get(key)?.label ?? before.get(key)?.label ?? key, before.get(key)?.value ?? 'None', after.get(key)?.value ?? 'None');
    }
  }
  return rows;
}
