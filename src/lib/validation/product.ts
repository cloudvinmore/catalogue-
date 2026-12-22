import { z } from 'zod';
import { BRANDS } from '@/lib/types';
import { ASSEMBLY_OPTIONS, AVAILABILITY_OPTIONS, INTERNAL_SPEC_KEYS, LEGACY_SPEC_KEYS, SPEC_CHOICES, SPEC_FIELDS, SPEC_KEYS, matchChoice, specLabel, specPriceProblem, structuredFieldFor, type SpecKey } from '@/lib/specs';

export const SKU_PATTERN = /^[A-Z0-9][A-Z0-9._-]*$/;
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
// A priced product always has real prices (018): only a Graphics draft carries 0, and it never comes through these schemas.
const money = z.number({ error: 'Enter an amount' }).finite().gt(0, 'Enter a price above ₹0').max(99_99_999, 'Too large');
const gstRate = z.number().refine((v) => (GST_RATES as readonly number[]).includes(v), 'Choose a GST rate');

/**
 * Structured specs (SPEC_FIELDS: availability, MOQ, packing, materials, sizes, assembly, care, warranty, manufacturer) plus up to 20 custom
 * details. Stored flat in products.specs (src/lib/specs.ts decides labels and order). Price-free staff read them too, so
 * nothing that looks like a price is accepted, and a custom detail may not reuse a structured name.
 */
const specsShape = {
  availability: z.enum(['', ...AVAILABILITY_OPTIONS], { error: 'Choose Ready stock, Made to order, Limited stock or Out of stock' }).default(''),
  moq: optionalText(100).default(''),
  packing: optionalText(100).default(''),
  box_dimensions: optionalText(200).default(''),
  frame_material: optionalText(200).default(''),
  leg_base: optionalText(200).default(''),
  dimensions: optionalText(200).default(''),
  seat_height: optionalText(200).default(''),
  finish: optionalText(200).default(''),
  weight: optionalText(100).default(''),
  assembly: z.enum(['', ...ASSEMBLY_OPTIONS], { error: 'Choose Assembly required or Pre-assembled' }).default(''),
  care: optionalText(300).default(''),
  warranty: optionalText(100).default(''),
  manufacturer: optionalText(100).default(''),
  extra: z
    .array(z.object({ key: z.string().trim().min(1, 'Name the detail').max(60), value: z.string().trim().min(1, 'Add a value').max(300) }))
    .max(20, 'At most 20 more details')
    .default([]),
} satisfies Record<SpecKey | 'extra', z.ZodType>;

export const specsSchema = z.object(specsShape).superRefine((s, ctx) => {
  for (const f of SPEC_FIELDS) {
    const problem = specPriceProblem(f.label, s[f.key]);
    if (problem) ctx.addIssue({ code: 'custom', path: [f.key], message: problem });
  }
  const seen = new Set<string>();
  s.extra.forEach((d, i) => {
    const name = d.key.trim().toLowerCase();
    const clash = structuredFieldFor(d.key);
    if (clash) ctx.addIssue({ code: 'custom', path: ['extra', i, 'key'], message: `Use the ${clash.label} box above` });
    else if (seen.has(name)) ctx.addIssue({ code: 'custom', path: ['extra', i, 'key'], message: 'This detail is already listed' });
    seen.add(name);
    const nameProblem = specPriceProblem(d.key, '');
    const valueProblem = specPriceProblem('', d.value);
    if (nameProblem) ctx.addIssue({ code: 'custom', path: ['extra', i, 'key'], message: nameProblem });
    else if (valueProblem) ctx.addIssue({ code: 'custom', path: ['extra', i, 'value'], message: valueProblem });
  });
});
export type SpecsData = z.output<typeof specsSchema>;

/** A fresh empty set (callers may push to `extra`, so never share one object). */
export const emptySpecs = (): SpecsData => ({
  availability: '',
  moq: '',
  packing: '',
  box_dimensions: '',
  frame_material: '',
  leg_base: '',
  dimensions: '',
  seat_height: '',
  finish: '',
  weight: '',
  assembly: '',
  care: '',
  warranty: '',
  manufacturer: '',
  extra: [],
});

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
    specs: specsSchema.default(emptySpecs),
    manufacturer_info: optionalText(1000).default(''),
    dp_price: money,
    mrp_price: money,
    gst_rate: gstRate.default(18),
    pieces_per_set: z.number().int('Whole number').min(1, 'At least 1').max(500).default(1),
    is_active: z.boolean().default(true),
    /** Left out: keep the stored status (new products: published). PENDING_MEDIA: hidden until Graphics adds photos. */
    publish_status: z.enum(['PUBLISHED', 'PENDING_MEDIA']).optional(),
    variants: z.array(variantSchema).min(1, 'Add at least one colour'),
  })
  .superRefine((p, ctx) => {
    if (p.mrp_price < p.dp_price) {
      ctx.addIssue({ code: 'custom', path: ['mrp_price'], message: 'MRP should not be below DP' });
    }
    const seen = new Set<string>();
    p.variants.forEach((v, i) => {
      if (seen.has(v.variant_sku)) ctx.addIssue({ code: 'custom', path: ['variants', i, 'variant_sku'], message: 'Duplicate colour code' });
      seen.add(v.variant_sku);
    });
    if (p.variants.filter((v) => v.is_hero).length > 1) {
      ctx.addIssue({ code: 'custom', path: ['variants'], message: 'Only one colour can be the main colour' });
    }
  });

export type ProductInput = z.input<typeof productSchema>;

const details = {
  name: z.string().trim().min(1, 'Name is required').max(200),
  brand: z.enum(BRANDS, { error: 'Choose a brand' }),
  categories: z.array(z.string().trim().min(1).max(60)).min(1, 'Add at least one category').max(12),
};

/** What a media-only editor may save. Strict: a price, SKU or status key is refused, not ignored. */
const colourName = z.string().trim().min(1, 'Enter each colour name').max(60);
const swatch = z.string().trim().regex(/^(#[0-9A-Fa-f]{6})?$/, 'Use #RRGGBB for the swatch');

/** A colour added from the price-free editor: it starts at the product's own price (database function add_product_colour). */
export const newColourSchema = z.strictObject({
  product_id: z.string().uuid(),
  variant_sku: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9._-]{1,49}$/, 'Enter a colour code: letters, numbers, dash, dot or underscore'),
  color_name: colourName,
  color_hex: swatch,
});

export const productMediaSchema = z.strictObject({
  id: z.string().uuid(),
  ...details,
  /** Sent only when changed. */
  tags: z.array(z.string().trim().min(1).max(40)).max(20, 'At most 20 tags').optional(),
  description: optionalText(4000).default(''),
  specs: specsSchema.default(emptySpecs),
  variants: z
    .array(
      z.strictObject({
        id: z.string().uuid(),
        images: z.array(z.string().min(1).max(300)).max(10, 'At most 10 photos per colour'),
        is_hero: z.boolean(),
        /** Both sent only for a renamed or re-swatched colour. */
        color_name: colourName.optional(),
        color_hex: swatch.optional(),
      }),
    )
    .max(60)
    .refine((v) => v.filter((x) => x.is_hero).length <= 1, 'Only one colour can be the main colour'),
});
export type ProductMediaInput = z.input<typeof productMediaSchema>;

/** A live product edited by someone who cannot publish: its colours and photos, nothing else. */
export const productPhotosSchema = productMediaSchema.pick({ id: true, variants: true });
export type ProductData = z.output<typeof productSchema>;

/** What a Manager may correct while approving, and what a change request may ask for. Only changed keys are sent. */
const changes = {
  name: details.name.optional(),
  brand: details.brand.optional(),
  categories: details.categories.optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20, 'At most 20 tags').optional(),
  description: optionalText(4000).optional(),
  specs: specsSchema.optional(),
  mrp_price: money.optional(),
  dp_price: money.optional(),
  gst_rate: gstRate.optional(),
  variant_deltas: z
    .array(z.strictObject({ variant_id: z.string().uuid(), price_delta: z.number().finite().min(-99_99_999).max(99_99_999) }))
    .max(60)
    .optional(),
};
export const productChangesSchema = z.strictObject(changes);
export type ProductChangesInput = z.input<typeof productChangesSchema>;

export const approveSubmissionSchema = z.strictObject({
  id: z.string().uuid(),
  /** `updated_at` as the reviewer saw it: a product resubmitted since then is not published unseen. */
  seen: z.string().min(1).max(40),
  edits: productChangesSchema.optional(),
});
export const rejectSchema = z.strictObject({ id: z.string().uuid(), note: z.string().trim().max(500, 'At most 500 characters').default('') });
export const updateRequestSchema = z.strictObject({
  product_id: z.string().uuid(),
  changes: productChangesSchema,
  note: z.string().trim().max(500, 'At most 500 characters').default(''),
});
export const approveUpdateSchema = z.strictObject({ id: z.string().uuid(), overrides: productChangesSchema.optional() });

/** The database's shape of a change: specs flat, only the keys that were sent. */
export function changesToJson({ specs, ...rest }: z.output<typeof productChangesSchema>) {
  return { ...rest, ...(specs ? { specs: specsToJson(specs) } : {}) };
}

/** A manager pricing a Graphics draft. */
export const productPricingSchema = z
  .strictObject({ id: z.string().uuid(), dp_price: money, mrp_price: money, gst_rate: gstRate })
  .refine((p) => p.mrp_price >= p.dp_price, { path: ['mrp_price'], message: 'MRP should not be below DP' });
export type ProductPricingInput = z.input<typeof productPricingSchema>;

export const sendBackSchema = z.strictObject({ id: z.string().uuid(), note: z.string().trim().min(1, 'Say what needs changing').max(500, 'At most 500 characters') });

/** Flatten form specs into the stored JSONB object: structured keys (frame_material, leg_base, ...) plus custom details by name. */
export function specsToJson(specs: ProductData['specs']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of SPEC_KEYS) if (specs[k]) out[k] = specs[k];
  for (const { key, value } of specs.extra) out[key] = value;
  return out;
}

/**
 * Stored specs -> form values. A pre-Update 3 `material`, or a custom detail typed with a structured name ("Packing",
 * "MOQ"), fills that field when it is empty (and is then saved under the field's key); snake_case custom keys get readable
 * names (load_capacity -> Load capacity). Availability and assembly take only their choices: anything else stays as a custom detail.
 */
export function specsFromJson(json: Record<string, unknown> | null | undefined): ProductData['specs'] {
  const specs: ProductData['specs'] = emptySpecs();
  const entries = Object.entries(json ?? {})
    .filter(([key]) => !INTERNAL_SPEC_KEYS.has(key))
    .map(([key, raw]) => [key, raw == null ? '' : String(raw).trim()] as const);
  const fill = (field: SpecKey, value: string) => {
    if (specs[field]) return false;
    const options = SPEC_CHOICES[field];
    const stored = options ? matchChoice(options, value) : value;
    if (stored === undefined) return false;
    // A choice field only ever receives one of its own options here.
    (specs as Record<string, unknown>)[field] = stored;
    return true;
  };
  const own = (key: string) => (SPEC_KEYS as readonly string[]).includes(key);
  for (const [key, value] of entries) if (own(key) && value && !fill(key as SpecKey, value)) specs.extra.push({ key: `Other ${key}`, value });
  for (const [key, value] of entries) {
    if (!value || own(key)) continue;
    const field = LEGACY_SPEC_KEYS[key] ?? structuredFieldFor(key)?.key;
    // Both set: keep the other value, under a name that does not clash.
    if (!field) specs.extra.push({ key: specLabel(key), value });
    else if (!fill(field, value)) specs.extra.push({ key: `Other ${key}`, value });
  }
  specs.extra.sort((a, b) => a.key.localeCompare(b.key, 'en', { sensitivity: 'base' }));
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
    publish_status: p.publish_status, // undefined is dropped from the JSON, so the stored status stays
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
