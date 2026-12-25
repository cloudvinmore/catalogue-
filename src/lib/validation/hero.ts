import { z } from 'zod';
import { BRAND_VIEWS, HERO_BANNER_PATH_RE, HERO_LIMITS, HERO_PRODUCT_LABEL_MAX, HERO_PRODUCT_SKU_RE, HERO_VIDEO_PATH_RE } from '@/lib/catalogue-shared';

const focus = z.number().int().min(0).max(100);
const side = z.number().int().min(HERO_LIMITS.minSide).max(HERO_LIMITS.maxSide);
const ratioOk = (s: { w: number; h: number }) => s.w / s.h >= HERO_LIMITS.minRatio && s.w / s.h <= HERO_LIMITS.maxRatio;

/** The optional destination a tap on the slide opens: a specific product OR the Promotions catalogue. */
const link = {
  productSku: z.string().trim().toUpperCase().regex(HERO_PRODUCT_SKU_RE).optional(),
  productLabel: z.string().trim().min(1).max(HERO_PRODUCT_LABEL_MAX).optional(),
  linkTarget: z.literal('promotions').optional(),
};

/**
 * One uploaded banner slide, the same ranges `normalizeHeroBanners` keeps when reading: an image (kind omitted or 'image'),
 * or a video with its WebP poster. Unknown keys are refused.
 */
export const heroSlideSchema = z
  .union([
    z.strictObject({ path: z.string().regex(HERO_BANNER_PATH_RE), kind: z.literal('image').optional(), w: side, h: side, fx: focus, fy: focus, ...link }),
    z.strictObject({ path: z.string().regex(HERO_VIDEO_PATH_RE), kind: z.literal('video'), posterPath: z.string().regex(HERO_BANNER_PATH_RE), w: side, h: side, fx: focus, fy: focus, ...link }),
  ])
  .refine(ratioOk, 'Use a photo or video between 100 and 12000 px, not thinner than 1:4 or wider than 6:1.');

const slidePath = z.string().refine((p) => HERO_BANNER_PATH_RE.test(p) || HERO_VIDEO_PATH_RE.test(p));
export const heroFocusSchema = z.object({ path: slidePath, fx: focus, fy: focus });
/** Linking a slide to a product (its code), the Promotions catalogue, or clearing back to the default brand catalogue. */
export const heroProductSchema = z.object({
  view: z.enum(BRAND_VIEWS),
  path: slidePath,
  sku: link.productSku.unwrap().nullable().optional(),
  target: z.enum(['brand', 'promotions', 'product']).optional(),
});
