import { z } from 'zod';
import { HERO_BANNER_PATH_RE, HERO_LIMITS } from '@/lib/catalogue-shared';

const focus = z.number().int().min(0).max(100);
const side = z.number().int().min(HERO_LIMITS.minSide).max(HERO_LIMITS.maxSide);

/** One uploaded banner slide, the same ranges `normalizeHeroBanners` keeps when reading. */
export const heroSlideSchema = z
  .object({ path: z.string().regex(HERO_BANNER_PATH_RE), w: side, h: side, fx: focus, fy: focus })
  .refine((s) => s.w / s.h >= HERO_LIMITS.minRatio && s.w / s.h <= HERO_LIMITS.maxRatio, 'Use a landscape image between 1:1 and 3:1.');

export const heroFocusSchema = z.object({ path: z.string().regex(HERO_BANNER_PATH_RE), fx: focus, fy: focus });
