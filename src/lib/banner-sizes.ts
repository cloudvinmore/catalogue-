import 'server-only';
import { bannerPresets, imageTransformsOn, type ImagePreset } from '@/lib/image-presets';

type StoredSlide = { path: string; kind?: 'image' | 'video'; posterPath?: string; w: number };
/** Smaller copies of a slide's picture (a video's poster). Absent = use the original. */
export type BannerSizes = { phoneUrl?: string; wideUrl?: string };

/**
 * The smaller copies of these Home banner slides, in their order. `sign` is the caller's own signer, and the paths are the ones it
 * has just been allowed to sign in full. Nothing is signed while the switch is off (image-presets.ts).
 */
export async function bannerSizes(slides: StoredSlide[], sign: (paths: string[], preset: ImagePreset) => Promise<Record<string, string>>): Promise<BannerSizes[]> {
  if (!imageTransformsOn()) return slides.map(() => ({}));
  const picture = (s: StoredSlide) => (s.kind === 'video' ? s.posterPath : s.path);
  const pathsFor = (preset: ImagePreset) => slides.flatMap((s) => (bannerPresets(s).includes(preset) ? [picture(s) ?? ''] : [])).filter(Boolean);
  const [phone, wide] = await Promise.all([sign(pathsFor('banner-phone'), 'banner-phone'), sign(pathsFor('banner-wide'), 'banner-wide')]);
  return slides.map((s) => {
    const path = picture(s);
    return path ? { ...(phone[path] ? { phoneUrl: phone[path] } : {}), ...(wide[path] ? { wideUrl: wide[path] } : {}) } : {};
  });
}
