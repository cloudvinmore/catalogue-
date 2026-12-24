'use client';

import { useId, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ImagePlus, Plus, X } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { showFlash } from '@/components/flash';
import { Button } from '@/components/ui/button';
import { ColourSwatch } from '@/components/ui/colour-swatch';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import { compressToWebp } from '@/lib/images/compress';
import { runSafeAction } from '@/lib/net-action';
import type { LibraryShade } from '@/lib/product-extras-shared';
import { getBrowserClient } from '@/lib/supabase/client';
import { saveShade } from './actions';

type Editing = LibraryShade | 'new' | null;

export function ShadeManager({ shades }: { shades: LibraryShade[] }) {
  const [editing, setEditing] = useState<Editing>(null);
  const add = (
    <Button onClick={() => setEditing('new')}>
      <Plus aria-hidden /> Add colour
    </Button>
  );
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-title">Made-to-order colours</h1>
        {shades.length ? add : null}
      </header>
      {shades.length ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {shades.map((s) => (
            <li key={s.id} className="min-w-0">
              <button
                type="button"
                onClick={() => setEditing(s)}
                className="press flex h-full w-full flex-col overflow-hidden rounded-card border border-line bg-surface text-left shadow-contact"
              >
                {s.swatchUrl ? (
                  <img src={s.swatchUrl} alt="" loading="lazy" className="aspect-[4/3] w-full border-b border-line bg-tint object-cover" />
                ) : (
                  <span aria-hidden className="aspect-[4/3] w-full border-b border-line" style={{ background: s.hex ?? 'var(--tint)' }} />
                )}
                <span className="flex flex-col gap-0.5 px-3.5 py-3">
                  <span className="text-[15px] font-semibold break-words first-letter:uppercase">{s.name}</span>
                  <span className="text-[13px] text-muted tabular-nums">{s.products === 1 ? '1 product' : `${s.products} products`}</span>
                  {s.isActive ? null : <span className="text-[13px] text-muted">Not offered now</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon={<Plus />} title="No colours yet" actions={add}>
          Add the colours people can order, then choose them on each product.
        </EmptyState>
      )}
      {editing ? <ShadeDialog key={editing === 'new' ? 'new' : editing.id} shade={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function ShadeDialog({ shade, onClose }: { shade: LibraryShade | null; onClose: () => void }) {
  const router = useRouter();
  const formId = useId();
  const file = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(shade?.name ?? '');
  const [hex, setHex] = useState(shade?.hex ?? '');
  const [isActive, setActive] = useState(shade?.isActive ?? true);
  const [photo, setPhoto] = useState({ path: shade?.swatchPath ?? null, url: shade?.swatchUrl ?? null });
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSave] = useTransition();
  const activeId = useId();

  async function upload(chosen: File) {
    setError(null);
    setUploading(true);
    try {
      const blob = await compressToWebp(chosen, { watermark: null, maxDimension: 400, targetMB: 0.05 });
      const path = `products/shades/${crypto.randomUUID()}.webp`;
      const { error: failed } = await (await getBrowserClient()).storage.from('product-images').upload(path, blob, { contentType: 'image/webp', cacheControl: '31536000', upsert: false });
      if (failed) throw failed;
      setPhoto({ path, url: URL.createObjectURL(blob) });
    } catch {
      // The CSP allows blob: for images, so the preview works; a failure here is the upload or an unreadable file.
      setError('The photo was not uploaded. Try another picture.');
    } finally {
      setUploading(false);
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (uploading) return;
    setError(null);
    startSave(async () => {
      const res = await runSafeAction(() =>
        saveShade({ id: shade?.id ?? null, name, hex: hex.trim() || null, swatchPath: photo.path, isActive, replaced: shade?.swatchPath ?? null }),
      );
      if (!res.ok) return setError(res.error);
      showFlash(shade ? 'Colour saved' : 'Colour added');
      router.refresh();
      onClose();
    });
  }

  return (
    <FloatingDialog
      open
      onClose={onClose}
      title={shade ? 'Edit colour' : 'Add colour'}
      size="sm"
      busy={saving || uploading}
      footer={
        <DialogActions>
          <Button variant="ghost" onClick={onClose} disabled={saving || uploading}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={saving || uploading || !name.trim()}>
            {saving ? 'Saving…' : 'Save colour'}
          </Button>
        </DialogActions>
      }
    >
      <form id={formId} onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex justify-center">
          <ColourSwatch hex={hex || null} image={photo.url} size="large" />
        </div>
        <Field label="Colour name" htmlFor="shade-name">
          <Input id="shade-name" name="shade-name" maxLength={60} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Colour on screen" htmlFor="shade-hex">
          <div className="flex gap-2">
            <input
              type="color"
              aria-label="Select the colour"
              value={/^#[0-9a-f]{6}$/i.test(hex) ? hex : '#8b5a2b'}
              onChange={(e) => setHex(e.target.value.toUpperCase())}
              className="h-11 w-14 shrink-0 cursor-pointer rounded-field border border-field bg-surface p-1"
            />
            <Input id="shade-hex" name="shade-hex" maxLength={7} autoComplete="off" spellCheck={false} placeholder="#8B5A2B" value={hex} onChange={(e) => setHex(e.target.value)} />
          </div>
        </Field>
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold">Close-up photo (optional)</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => file.current?.click()} disabled={uploading}>
              <ImagePlus aria-hidden /> {uploading ? 'Uploading…' : photo.path ? 'Replace photo' : 'Add photo'}
            </Button>
            {photo.path ? (
              <Button variant="ghost" onClick={() => setPhoto({ path: null, url: null })}>
                <X aria-hidden /> Remove
              </Button>
            ) : null}
          </div>
          <p className="text-xs text-muted">A close picture of the fabric or finish. It replaces the flat colour.</p>
          <input
            ref={file}
            type="file"
            accept="image/*"
            className="sr-only"
            tabIndex={-1}
            aria-label="Swatch photo"
            onChange={(e) => {
              const chosen = e.target.files?.[0];
              e.target.value = '';
              if (chosen) void upload(chosen);
            }}
          />
        </div>
        <div className="flex min-h-11 items-center justify-between gap-3">
          <span id={activeId} className="text-sm font-semibold">
            Available to order
          </span>
          <Switch checked={isActive} onCheckedChange={setActive} aria-labelledby={activeId} />
        </div>
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
      </form>
    </FloatingDialog>
  );
}
