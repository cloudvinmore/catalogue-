/*
 * Smaller copies of product photos and banners: Supabase resizes the file as it is served, so a phone downloads a fraction of the
 * bytes. OFF unless SUPABASE_IMAGE_TRANSFORMS=true (the older name SMALL_PRODUCT_PHOTOS=true still works). It needs the Supabase Pro
 * plan with "Enable Image Transformations" switched on first, and is billed per original photo, however many sizes are asked for.
 * While off, every screen gets exactly the ordinary link.
 *
 * Only the width is given, with `contain`: the default (`cover`) would crop the picture. Never used for a product page, full-screen
 * photo, editor, slideshow, PDF or shared photo. Pure (no server import), so scripts/check-image-presets.ts tests these rules.
 */
export const IMAGE_PRESETS = {
  /** List tiles and thumbnails. */
  thumb: { width: 400, resize: 'contain', quality: 75 },
  /** Home banner on a phone; the catalogue's brand tiles from 768px. */
  'banner-phone': { width: 1080, resize: 'contain', quality: 75 },
  /** Home banner from 768px, for a stored picture wider than this. */
  'banner-wide': { width: 1600, resize: 'contain', quality: 75 },
} as const;

export type ImagePreset = keyof typeof IMAGE_PRESETS;
export type ImageTransform = (typeof IMAGE_PRESETS)[ImagePreset];

export const imageTransformsOn = (env: Record<string, string | undefined> = process.env): boolean =>
  env.SUPABASE_IMAGE_TRANSFORMS === 'true' || env.SMALL_PRODUCT_PHOTOS === 'true';

/** The preset to use for this request, or null for the original file. */
export function activePreset(bucket: string, preset: string | undefined, env?: Record<string, string | undefined>): ImagePreset | null {
  if (!preset || bucket !== 'product-images' || !Object.hasOwn(IMAGE_PRESETS, preset) || !imageTransformsOn(env)) return null;
  return preset as ImagePreset;
}

/** Part of every cache key: name, width and quality, so two sizes never share a link and a changed size makes new ones. */
export function presetKey(preset: ImagePreset | null): string {
  if (!preset) return '';
  const { width, quality } = IMAGE_PRESETS[preset];
  return `${preset}-w${width}q${quality}/`;
}

/** Every key a file may be kept under: the original's and one for each size. */
export const allPresetKeys = (): string[] => ['', ...(Object.keys(IMAGE_PRESETS) as ImagePreset[]).map(presetKey)];

/** Which smaller copies a stored banner is worth. A picture is never asked for wider than it is. */
export const bannerPresets = (slide: { w: number; kind?: 'image' | 'video' }): ImagePreset[] => [
  ...(slide.w >= IMAGE_PRESETS['banner-phone'].width ? (['banner-phone'] as const) : []),
  // A video's poster has a size of its own, which is not recorded.
  ...(slide.kind !== 'video' && slide.w > IMAGE_PRESETS['banner-wide'].width ? (['banner-wide'] as const) : []),
];
