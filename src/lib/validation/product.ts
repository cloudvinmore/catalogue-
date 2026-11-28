import { z } from 'zod';
import { BRANDS } from '@/lib/types';

export const SKU_PATTERN = /^[A-Z0-9][A-Z0-9._-]*$/;
export const SPEC_KEYS = ['dimensions', 'material', 'weight', 'warranty'] as const;
export const GST_RATES = [0, 5, 12, 18, 28] as const;

const sku = (max: number) =>
  z
    .string()
    .trim()
    .toUpperCase()
    .min(2, 'At least 2 characters')
    .max(max, `At most ${max} characters`)
    .regex(SKU_PATTERN, 'Use letters, numbers, dash, dot or underscore only');

const optionalText = (max: number) => z.string().trim().max(max, `At most ${max} characters`);
const money = z.number({ error: 'Enter an amount' }).finite().min(0, 'Cannot be negative').max(99_99_999, 'Too large');

export const variantSchema = z.object({
  id: z.string().uuid().optional(),
  variant_sku: sku(50),
  color_name: z.string().trim().min(1, 'Colour name is required').max(60),
  color_hex: z
    .string()
    .trim()
    .regex(/^(#[0-9A-Fa-f]{6})?$/, 'Use #RRGGBB')
    .optional()
    .default(''),
  price_delta: z.number().finite().min(-99_99_999).max(99_99_999).default(0),
  images: z.array(z.string().min(1).max(300)).max(10, 'At most 10 photos per colour').default([]),
  is_hero: z.boolean().default(false),
  is_active: z.boolean().default(true),
});

export const productSchema = z
  .object({
    id: z.string().uuid().optional(),
    sku_code: sku(40),
    name: z.string().trim().min(1, 'Name is required').max(200),
    brand: z.enum(BRANDS, { error: 'Choose a brand' }),
    sub_brand: optionalText(60).default(''),
    categories: z.array(z.string().trim().min(1).max(60)).min(1, 'Add at least one category').max(12),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    description: optionalText(4000).default(''),
    specs: z
      .object({
        dimensions: optionalText(200).default(''),
        material: optionalText(200).default(''),
        weight: optionalText(100).default(''),
        warranty: optionalText(100).default(''),
        extra: z.array(z.object({ key: z.string().trim().min(1).max(60), value: z.string().trim().min(1).max(300) })).max(20).default([]),
      })
      .default({ dimensions: '', material: '', weight: '', warranty: '', extra: [] }),
    manufacturer_info: optionalText(1000).default(''),
    dp_price: money,
    mrp_price: money,
    gst_rate: z.number().refine((v) => (GST_RATES as readonly number[]).includes(v), 'Choose a GST rate').default(18),
    pieces_per_set: z.number().int('Whole number').min(1, 'At least 1').max(500).default(1),
    is_active: z.boolean().default(true),
    variants: z.array(variantSchema).min(1, 'Add at least one colour'),
  })
  .superRefine((p, ctx) => {
    if (p.mrp_price < p.dp_price) {
      ctx.addIssue({ code: 'custom', path: ['mrp_price'], message: 'MRP should not be below DP' });
    }
    const seen = new Set<string>();
    p.variants.forEach((v, i) => {
      if (seen.has(v.variant_sku)) ctx.addIssue({ code: 'custom', path: ['variants', i, 'variant_sku'], message: 'Duplicate colour SKU' });
      seen.add(v.variant_sku);
    });
    if (p.variants.filter((v) => v.is_hero).length > 1) {
      ctx.addIssue({ code: 'custom', path: ['variants'], message: 'Only one colour can be the main colour' });
    }
  });

export type ProductInput = z.input<typeof productSchema>;
export type ProductData = z.output<typeof productSchema>;

/** Flatten form specs into the stored JSONB object. */
export function specsToJson(specs: ProductData['specs']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of SPEC_KEYS) if (specs[k]) out[k] = specs[k];
  for (const { key, value } of specs.extra) out[key] = value;
  return out;
}

export function specsFromJson(json: Record<string, unknown> | null | undefined): ProductData['specs'] {
  const specs: ProductData['specs'] = { dimensions: '', material: '', weight: '', warranty: '', extra: [] };
  for (const [key, raw] of Object.entries(json ?? {})) {
    const value = raw == null ? '' : String(raw);
    if ((SPEC_KEYS as readonly string[]).includes(key)) specs[key as (typeof SPEC_KEYS)[number]] = value;
    else if (value) specs.extra.push({ key, value });
  }
  return specs;
}

/** Shape expected by public.admin_upsert_products(jsonb). */
export function toRpcProduct(p: ProductData) {
  return {
    id: p.id,
    sku_code: p.sku_code,
    name: p.name,
    brand: p.brand,
    sub_brand: p.sub_brand,
    categories: p.categories,
    tags: p.tags,
    description: p.description,
    specs: specsToJson(p.specs),
    manufacturer_info: p.manufacturer_info,
    dp_price: p.dp_price,
    mrp_price: p.mrp_price,
    gst_rate: p.gst_rate,
    pieces_per_set: p.pieces_per_set,
    is_active: p.is_active,
    variants: p.variants.map((v) => ({
      id: v.id,
      variant_sku: v.variant_sku,
      color_name: v.color_name,
      color_hex: v.color_hex || null,
      price_delta: v.price_delta,
      images: v.images,
      is_hero: v.is_hero,
      is_active: v.is_active,
    })),
  };
}
