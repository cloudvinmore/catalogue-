'use client';

import { useEffect, useRef, useState } from 'react';
import { ImageOff, ImagePlus, Loader2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { BRAND_VIEWS, BRAND_VIEW_LABEL, type BrandView } from '@/lib/catalogue-shared';
import { compressToWebp } from '@/lib/images/compress';
import { getBrowserClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { removeHeroBanner, saveHeroBanner } from './actions';

const BUCKET = 'product-images';
const DOT: Partial<Record<BrandView, string>> = { WESTLA: 'bg-brand-vesla', WONDERWOOD: 'bg-brand-wonderwud', GENERAL: 'bg-brand-general' };

export type BannerState = Record<BrandView, { url: string | null }>;

/**
 * Optional photo for the Home hero of each catalogue view. Compressed to WebP in the browser, uploaded to the private
 * product-images bucket under banners/, and its path saved in app_settings.hero_banners (the one settings key a catalogue
 * editor may write). Each upload gets a new file name, so phones never keep showing the old photo from their cache.
 */
export function BannerManager({ initial }: { initial: BannerState }) {
  const [banners, setBanners] = useState<BannerState>(initial);
  const [busy, setBusy] = useState<{ view: BrandView; label: string } | null>(null);
  const [message, setMessage] = useState<{ view: BrandView; ok: boolean; text: string } | null>(null);
  const [confirming, setConfirming] = useState<BrandView | null>(null);
  const inputs = useRef<Partial<Record<BrandView, HTMLInputElement | null>>>({});

  // A removal needs a second tap; the first one lapses after a few seconds so a stray tap never deletes a photo.
  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(null), 4000);
    return () => clearTimeout(t);
  }, [confirming]);

  async function upload(view: BrandView, file: File) {
    setMessage(null);
    setConfirming(null);
    if (!file.type.startsWith('image/')) {
      setMessage({ view, ok: false, text: 'Choose an image file.' });
      return;
    }
    try {
      setBusy({ view, label: 'Compressing…' });
      const blob = await compressToWebp(file, { maxDimension: 1600, targetMB: 0.4 });
      const path = `banners/${view.toLowerCase()}-${Date.now().toString(36)}.webp`;
      setBusy({ view, label: `Uploading ${Math.round(blob.size / 1024)} KB…` });
      const { error } = await getBrowserClient().storage.from(BUCKET).upload(path, blob, { contentType: 'image/webp', cacheControl: '31536000', upsert: false });
      if (error) throw error;
      const saved = await saveHeroBanner(view, path);
      if (!saved.ok) throw new Error(saved.error);
      setBanners((b) => ({ ...b, [view]: { url: URL.createObjectURL(blob) } }));
      setMessage({ view, ok: true, text: 'Banner saved.' });
    } catch (e) {
      setMessage({ view, ok: false, text: e instanceof Error ? e.message : 'Upload failed. Try again.' });
    } finally {
      setBusy(null);
      const input = inputs.current[view];
      if (input) input.value = '';
    }
  }

  async function remove(view: BrandView) {
    if (confirming !== view) {
      setConfirming(view);
      return;
    }
    setConfirming(null);
    setMessage(null);
    setBusy({ view, label: 'Removing…' });
    const res = await removeHeroBanner(view);
    setBusy(null);
    if (res.ok) {
      setBanners((b) => ({ ...b, [view]: { url: null } }));
      setMessage({ view, ok: true, text: 'Banner removed.' });
    } else setMessage({ view, ok: false, text: res.error });
  }

  return (
    <Card>
      <CardHeader>
        <p className="text-sm text-muted">
          One landscape photo per catalogue, at least 1200 px wide. It is cropped to fit, so keep the subject near the centre. Without a photo, Home shows the brand name on a plain panel.
        </p>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        {BRAND_VIEWS.map((view) => {
          const row = banners[view];
          const working = busy?.view === view;
          const note = message?.view === view ? message : null;
          return (
            <div key={view} className="flex flex-col gap-3 rounded-2xl border border-line bg-paper p-3">
              <div className="relative aspect-[16/10] overflow-hidden rounded-xl bg-tint">
                {row.url ? (
                  <img src={row.url} alt={`${BRAND_VIEW_LABEL[view]} banner`} width={1600} height={1000} className="absolute inset-0 size-full object-cover" />
                ) : (
                  <span className="absolute inset-0 flex items-center justify-center text-muted">
                    <ImageOff className="size-6" aria-label="No banner yet" />
                  </span>
                )}
              </div>
              <div translate="no" className="flex items-center gap-2 font-semibold">
                {DOT[view] ? <span className={cn('size-2.5 rounded-full', DOT[view])} aria-hidden /> : null}
                {BRAND_VIEW_LABEL[view]}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={(el) => {
                    inputs.current[view] = el;
                  }}
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  tabIndex={-1}
                  aria-label={`${BRAND_VIEW_LABEL[view]} banner file`}
                  onChange={(e) => e.target.files?.[0] && upload(view, e.target.files[0])}
                />
                <Button variant="outline" disabled={!!busy} onClick={() => inputs.current[view]?.click()}>
                  {working ? <Loader2 className="animate-spin" /> : <ImagePlus />}
                  {working ? busy.label : row.url ? 'Replace image' : 'Upload image'}
                </Button>
                {row.url ? (
                  <Button variant={confirming === view ? 'destructive' : 'ghost'} disabled={!!busy} onClick={() => remove(view)}>
                    <Trash2 /> {confirming === view ? 'Tap again to remove' : 'Remove'}
                  </Button>
                ) : null}
              </div>
              {note ? (
                <p role={note.ok ? 'status' : 'alert'} className={cn('text-sm', note.ok ? 'text-ok' : 'text-danger')}>
                  {note.text}
                </p>
              ) : null}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
