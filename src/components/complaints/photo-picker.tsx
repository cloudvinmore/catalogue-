'use client';

import { useEffect, useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { MAX_COMPLAINT_PHOTOS } from '@/lib/complaints/shared';
import { compressToWebp } from '@/lib/images/compress';

export type PickedPhoto = { id: string; blob: Blob; url: string };

/** Up to three photos, each compressed to WebP in the browser. Photos only: a video is refused. */
export function PhotoPicker({ value, onChange, disabled, label = 'Add a photo', max = MAX_COMPLAINT_PHOTOS }: { value: PickedPhoto[]; onChange: (next: PickedPhoto[]) => void; disabled?: boolean; label?: string; max?: number }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const urls = useRef<string[]>([]);

  useEffect(() => {
    const held = urls.current;
    return () => held.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  async function add(files: FileList | null) {
    if (!files?.length) return;
    setError(null);
    const room = max - value.length;
    const picked = [...files].slice(0, room);
    if (picked.some((f) => !f.type.startsWith('image/'))) return setError('Only photos can be attached. Videos are not accepted.');
    setBusy(true);
    try {
      const next = [...value];
      for (const f of picked) {
        const blob = await compressToWebp(f);
        const url = URL.createObjectURL(blob);
        urls.current.push(url);
        next.push({ id: crypto.randomUUID(), blob, url });
      }
      onChange(next);
    } catch {
      setError('That photo could not be read. Try another.');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-wrap gap-2">
        {value.map((p) => (
          <li key={p.id} className="relative size-24 overflow-hidden rounded-card border border-line bg-tint">
            <img src={p.url} alt="Attached photo" width={96} height={96} className="size-full object-cover" />
            <button
              type="button"
              aria-label="Remove photo"
              disabled={disabled}
              onClick={() => onChange(value.filter((x) => x.id !== p.id))}
              className="glass-scrim press-sm absolute top-1 right-1 grid size-8 place-items-center rounded-full text-white"
            >
              <X className="size-4" aria-hidden />
            </button>
          </li>
        ))}
        {value.length < max ? (
          <li>
            <button
              type="button"
              onClick={() => input.current?.click()}
              disabled={disabled || busy}
              className="press flex size-24 flex-col items-center justify-center gap-1 rounded-card border border-dashed border-line-strong bg-surface text-xs font-medium text-ink-2 hover:bg-tint disabled:opacity-50"
            >
              <ImagePlus className="size-5" aria-hidden />
              {busy ? 'Preparing…' : label}
            </button>
          </li>
        ) : null}
      </ul>
      <input ref={input} type="file" accept="image/*" multiple className="sr-only" tabIndex={-1} aria-label={label} onChange={(e) => void add(e.target.files)} />
      <p className="text-xs text-muted">{max === 1 ? 'One photo. No videos.' : `Up to ${max} photos. No videos.`}</p>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
