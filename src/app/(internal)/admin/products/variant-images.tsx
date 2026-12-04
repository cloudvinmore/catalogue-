'use client';

import { useRef, useState } from 'react';
import { ArrowLeft, ImagePlus, Loader2, Star, Trash2 } from 'lucide-react';
import { SLOW_NOTE, useSlowStatus } from '@/lib/use-slow-status';
import { compressToWebp } from '@/lib/images/compress';
import { getBrowserClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';

const BUCKET = 'product-images';

/**
 * Multi-angle photos for one colour. Compresses to WebP in the browser, uploads straight to
 * the private `product-images` bucket (admin-only write policy) and returns storage paths.
 * The first photo is the main angle.
 */
export function VariantImages({
  paths,
  onChange,
  signedUrls,
  skuCode,
  variantSku,
  watermarkText,
  onUploaded,
}: {
  paths: string[];
  onChange: (next: string[]) => void;
  signedUrls: Record<string, string>;
  skuCode: string;
  variantSku: string;
  watermarkText: string | null;
  onUploaded: (path: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const slow = useSlowStatus(!!busy);
  const [error, setError] = useState<string | null>(null);

  const ready = /^[A-Z0-9][A-Z0-9._-]+$/.test(skuCode) && /^[A-Z0-9][A-Z0-9._-]+$/.test(variantSku);

  async function upload(files: FileList) {
    setError(null);
    const supabase = getBrowserClient();
    const added: string[] = [];
    let i = 0;
    for (const file of Array.from(files)) {
      i++;
      if (!file.type.startsWith('image/')) continue;
      setBusy(`Preparing photo ${i} of ${files.length}…`);
      try {
        const blob = await compressToWebp(file, { watermark: watermarkText });
        const path = `products/${skuCode}/${variantSku}/${crypto.randomUUID()}.webp`;
        setBusy(`Uploading ${i} of ${files.length} (${Math.round(blob.size / 1024)} KB)…`);
        const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, blob, {
          contentType: 'image/webp',
          cacheControl: '31536000',
          upsert: false,
        });
        if (upErr) throw upErr;
        added.push(path);
        onUploaded(path);
        setPreviews((p) => ({ ...p, [path]: URL.createObjectURL(blob) }));
      } catch (e) {
        void e;
        setError(
          navigator.onLine
            ? `${file.name} did not upload: the server did not accept it (photos up to 1 MB after compression). Try that photo again.`
            : `${file.name} did not upload because the connection dropped. Reconnect, then add it again.`,
        );
      }
    }
    if (added.length) onChange([...paths, ...added]);
    setBusy(null);
    if (inputRef.current) inputRef.current.value = '';
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {paths.map((path, idx) => {
          const src = previews[path] ?? signedUrls[path];
          return (
            <figure key={path} className="relative size-24 overflow-hidden rounded-field border border-line bg-paper">
              {src ? <img src={src} alt={`Photo ${idx + 1}`} className="size-full object-cover" /> : null}
              {idx === 0 ? (
                <span className="absolute top-1 left-1 rounded-tag bg-scrim/80 px-1 text-[10px] text-on-scrim">Main</span>
              ) : null}
              <div className="absolute inset-x-0 bottom-0 flex justify-between bg-scrim/70 p-0.5">
                <button
                  type="button"
                  aria-label="Make main photo"
                  disabled={idx === 0}
                  onClick={() => onChange([path, ...paths.filter((p) => p !== path)])}
                  className="rounded-tag p-1 text-on-scrim disabled:opacity-30"
                >
                  {idx === 0 ? <Star className="size-3.5" /> : <ArrowLeft className="size-3.5" />}
                </button>
                <button
                  type="button"
                  aria-label="Remove photo"
                  onClick={() => onChange(paths.filter((p) => p !== path))}
                  className="rounded-tag p-1 text-on-scrim"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            </figure>
          );
        })}
        <Button
          variant="outline"
          className="size-24 flex-col text-xs"
          disabled={!ready || !!busy || paths.length >= 10}
          onClick={() => inputRef.current?.click()}
        >
          {busy ? <Loader2 className="animate-spin" /> : <ImagePlus />}
          Add photos
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => e.target.files && e.target.files.length && upload(e.target.files)}
        />
      </div>
      {!ready ? <p className="text-xs text-muted">Enter the product SKU and colour SKU before adding photos.</p> : null}
      {busy ? (
        <p role="status" className="text-xs text-muted tabular-nums">
          {busy}
          {slow ? ` ${SLOW_NOTE}` : ''}
        </p>
      ) : null}
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </div>
  );
}
