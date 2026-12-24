import { z } from 'zod';
import { KIOSK_BRAND_FILTERS, SLIDESHOW_AVAILABILITY, type SlideshowFilter } from '@/lib/kiosk-shared';

// Apart from kiosk-shared.ts on purpose: that file is in the staff shell, and zod with it would be on every staff page.
// Only server code and scripts import this one.

const mrpBoundSchema = z
  .preprocess((v) => {
    if (v === '' || v === null || v === undefined) return null;
    if (typeof v === 'string') {
      const cleaned = v.replace(/,/g, '').trim();
      if (!cleaned) return null;
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : v;
    }
    return v;
  }, z.number().finite().nonnegative().max(100_000_000).nullable())
  .optional();

/**
 * ONE shared Zod schema for slideshow filter options, live count, cookie persistence, and /kiosk playback.
 * MRP bounds may arrive from a priced viewer; the server resolver drops the `mrp` key completely before any
 * query whenever `getViewer().priced` is false.
 */
export const slideshowFilterSchema = z.object({
  brand: z.enum(KIOSK_BRAND_FILTERS).default('ALL'),
  categories: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  colour: z
    .preprocess((v) => {
      if (typeof v !== 'string') return null;
      const clean = v.replace(/\s+/g, ' ').trim();
      return clean ? clean : null;
    }, z.string().min(1).max(60).nullable())
    .default(null),
  availability: z.array(z.enum(SLIDESHOW_AVAILABILITY)).max(3).default([]),
  recentlyAdded: z.boolean().default(false),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  mrp: z
    .object({
      min: mrpBoundSchema,
      max: mrpBoundSchema,
    })
    .optional(),
});

// The shape in kiosk-shared.ts and this schema must stay the same: a difference fails the type check here.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
export const SLIDESHOW_FILTER_SHAPE_MATCHES: Same<z.infer<typeof slideshowFilterSchema>, SlideshowFilter> = true;
