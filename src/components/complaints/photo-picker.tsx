'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, Loader2, X } from 'lucide-react';
import { FieldCheck } from '@/components/ui/field-check';
import { MAX_COMPLAINT_PHOTOS } from '@/lib/complaints/shared';
import { compressComplaintPhoto } from '@/lib/images/compress';
import { getBrowserClient } from '@/lib/supabase/client';

export type PickedPhoto = { id: string; blob: Blob; url: string };

/** Up to three photo slots, each photo compressed to WebP in the browser. Photos only: a video is refused. */
export function PhotoPicker({ value, onChange, disabled, label = 'Add photo', max = MAX_COMPLAINT_PHOTOS, onBusyChange }: { value: PickedPhoto[]; onChange: (next: PickedPhoto[]) => void; disabled?: boolean; label?: string; max?: number; /** True while picked photos are still being compressed, so a form can hold its Submit button. */ onBusyChange?: (busy: boolean) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const urls = useRef<string[]>([]);

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  useEffect(() => {
    const held = urls.current;
    return () => held.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  async function add(files: FileList | null) {
    if (!files?.length) return;
    void getBrowserClient().catch(() => undefined); // ready by the time the form is sent
    setError(null);
    const room = max - value.length;
    setOver(files.length > room);
    const picked = [...files].slice(0, room);
    if (picked.some((f) => !f.type.startsWith('image/'))) {
      if (input.current) input.current.value = '';
      return setError('Only photos can be attached. Videos are not accepted.');
    }
    setBusy(true);
    try {
      // All picked photos compress together (order kept); one that cannot be read does not drop the others.
      const results = await Promise.allSettled(picked.map((f) => compressComplaintPhoto(f)));
      const next = [...value];
      let failed = false;
      for (const r of results) {
        if (r.status === 'fulfilled') {
          const url = URL.createObjectURL(r.value);
          urls.current.push(url);
          next.push({ id: crypto.randomUUID(), blob: r.value, url });
        } else failed = true;
      }
      onChange(next);
      if (failed) setError('Unable to read this photo. Please choose another.');
    } catch {
      setError('Unable to read this photo. Please choose another.');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  const empty = Math.max(0, max - value.length);

  return (
    <div className="flex flex-col gap-2">
      <ul className="grid grid-cols-3 gap-2 sm:gap-3">
        {value.map((p, i) => (
          <li key={p.id} className="fade-in relative aspect-square overflow-hidden rounded-field bg-tint">
            <img src={p.url} alt={`Attached photo ${i + 1}`} width={160} height={160} className="size-full object-cover outline-1 -outline-offset-1 outline-black/10" />
            <button type="button" aria-label={`Remove photo ${i + 1}`} disabled={disabled} onClick={() => onChange(value.filter((x) => x.id !== p.id))} className="press-sm absolute top-0 right-0 grid size-11 place-items-center rounded-full">
              <span className="glass-scrim grid size-8 place-items-center rounded-full text-on-scrim">
                <X className="size-4" aria-hidden />
              </span>
            </button>
          </li>
        ))}
        {Array.from({ length: empty }, (_, i) => (
          <li key={`slot-${value.length + i}`} className="aspect-square">
            <button
              type="button"
              onClick={() => input.current?.click()}
              disabled={disabled || busy}
              aria-label={i === 0 ? undefined : `${label}, slot ${value.length + i + 1}`}
              className="press flex size-full flex-col items-center justify-center gap-1.5 rounded-field border border-dashed border-line-strong bg-paper/60 px-1 text-center text-xs font-medium text-ink-2 hover:border-field hover:bg-tint disabled:opacity-50"
            >
              {busy && i === 0 ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Camera className="size-5" aria-hidden />}
              {i === 0 ? (busy ? 'Preparing…' : label) : null}
            </button>
          </li>
        ))}
      </ul>
      <input ref={input} type="file" accept="image/*" multiple={max > 1} className="sr-only" tabIndex={-1} aria-label={label} onChange={(e) => void add(e.target.files)} />
      <p className="text-xs text-muted">{max === 1 ? 'One photo. No videos.' : `Up to ${max} photos. No videos.`}</p>
      {max > 1 ? (
        <FieldCheck
          error={over && value.length >= max ? `Maximum ${max} photos. The first ${max} were kept.` : null}
          ok={value.length ? `${value.length} of ${max} ${max === 1 ? 'photo' : 'photos'} added` : null}
        />
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
