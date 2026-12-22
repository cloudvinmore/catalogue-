'use client';

import { useId, useImperativeHandle, useRef, useState, useTransition } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';
import { FileText, Film, Upload, X } from 'lucide-react';
import Link from '@/components/app-link';
import { Button } from '@/components/ui/button';
import { ColourSwatch } from '@/components/ui/colour-swatch';
import { Field, Input } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import { runSafeAction } from '@/lib/net-action';
import {
  GUIDE_MAX_BYTES,
  MAX_SHADES_PER_PRODUCT,
  PRODUCT_FILES_BUCKET,
  VIDEO_MAX_BYTES,
  fileNameOf,
  fileSlug,
  type EditExtras,
  type LibraryShade,
  type StoredFile,
} from '@/lib/product-extras-shared';
import { getBrowserClient } from '@/lib/supabase/client';
import type { ActionResult } from '@/lib/utils';
import { EntrySection } from './details-fields';
import { discardProductFiles, saveProductExtras } from './extras-actions';
import { refreshShades } from './shades/actions';

/*
 * Migration 057 on the add / edit screens. It keeps its own state (not part of the product form's schema) and the form calls
 * `save(productId)` once the product itself is stored. Nothing here is a price.
 */

export type ExtrasHandle = {
  /** A sentence to show instead of saving, or null. */
  problem: () => string | null;
  /** Saves only what changed. */
  save: (productId: string) => Promise<ActionResult>;
  /** The form was abandoned: remove what it uploaded. */
  discard: () => Promise<void>;
};

type Values = { moq: string; pack: string; madeToOrder: boolean; shadeIds: string[]; video: StoredFile | null; guide: StoredFile | null };

const WHOLE = /^\d{1,6}$/;
const toQty = (s: string) => (s.trim() === '' ? null : Number(s.trim()));
const badQty = (s: string) => s.trim() !== '' && (!WHOLE.test(s.trim()) || Number(s) < 1 || Number(s) > 100000);
const QTY_ERROR = 'Use a whole number from 1.';

export function ProductExtrasSection({
  initial,
  filesOnly = false,
  ref,
}: {
  initial: EditExtras;
  /** Video and guide only (media people and the price-free editor). */
  filesOnly?: boolean;
  ref: React.Ref<ExtrasHandle>;
}) {
  const full = initial.full && !filesOnly;
  const start: Values = {
    moq: initial.moqQty ? String(initial.moqQty) : '',
    pack: initial.packQty ? String(initial.packQty) : '',
    madeToOrder: initial.madeToOrder,
    shadeIds: initial.shadeIds,
    video: initial.video,
    guide: initial.guide,
  };
  const [values, setValues] = useState(start);
  const saved = useRef(start);
  const uploaded = useRef<string[]>([]);
  const set = (patch: Partial<Values>) => setValues((v) => ({ ...v, ...patch }));

  useImperativeHandle(ref, () => ({
    problem: () => (full && (badQty(values.moq) || badQty(values.pack)) ? 'MOQ and pieces per carton must be whole numbers from 1.' : null),
    save: async (productId) => {
      const was = saved.current;
      const patch: Record<string, unknown> = {};
      if (full) {
        if (values.moq.trim() !== was.moq) patch.moqQty = toQty(values.moq);
        if (values.pack.trim() !== was.pack) patch.packQty = toQty(values.pack);
        if (values.madeToOrder !== was.madeToOrder) patch.madeToOrder = values.madeToOrder;
        if (values.shadeIds.join() !== was.shadeIds.join()) patch.shadeIds = values.shadeIds;
      }
      if (values.video?.path !== was.video?.path) patch.videoPath = values.video?.path ?? null;
      if (values.guide?.path !== was.guide?.path) patch.guidePath = values.guide?.path ?? null;
      if (!Object.keys(patch).length) {
        if (uploaded.current.length) await discardProductFiles(uploaded.current.filter((p) => p !== values.video?.path && p !== values.guide?.path));
        return { ok: true };
      }
      const res = await runSafeAction(() => saveProductExtras({ id: productId, uploaded: uploaded.current, ...patch }));
      if (res.ok) {
        saved.current = { ...values, moq: values.moq.trim(), pack: values.pack.trim() };
        uploaded.current = [];
      }
      return res;
    },
    discard: async () => {
      if (uploaded.current.length) await discardProductFiles(uploaded.current);
    },
  }));

  return (
    <EntrySection title={full ? 'Order details and media' : 'Video and assembly guide'}>
      {full ? (
        <>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Field label="MOQ" htmlFor="extras-moq" hint="Smallest order. Leave empty if there is none." error={badQty(values.moq) ? QTY_ERROR : undefined}>
              <Input id="extras-moq" name="moq" inputMode="numeric" autoComplete="off" className="tabular-nums" value={values.moq} onChange={(e) => set({ moq: e.target.value })} />
            </Field>
            <Field label="Pieces per carton" htmlFor="extras-pack" hint={<PackHint />} error={badQty(values.pack) ? QTY_ERROR : undefined}>
              <Input id="extras-pack" name="pack" inputMode="numeric" autoComplete="off" className="tabular-nums" value={values.pack} onChange={(e) => set({ pack: e.target.value })} />
            </Field>
          </div>
          <MadeToOrder
            on={values.madeToOrder}
            selected={values.shadeIds}
            library={initial.library}
            onToggle={(madeToOrder) => set({ madeToOrder })}
            onSelect={(shadeIds) => set({ shadeIds })}
          />
        </>
      ) : null}
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <FileField
          label="Product video"
          help={'MP4 or WebM, up to 25\u00a0MB.'}
          add="Add video"
          icon={<Film aria-hidden />}
          accept="video/mp4,video/webm"
          folder="videos"
          max={VIDEO_MAX_BYTES}
          tooBig="The video is over 25 MB. Trim it or export it smaller."
          types={{ 'video/mp4': 'mp4', 'video/webm': 'webm' }}
          value={values.video}
          onChange={(video) => set({ video })}
          onUploaded={(path) => uploaded.current.push(path)}
        />
        <FileField
          label="Assembly guide"
          help={'PDF, up to 10\u00a0MB.'}
          add="Add PDF"
          icon={<FileText aria-hidden />}
          accept="application/pdf"
          folder="manuals"
          max={GUIDE_MAX_BYTES}
          tooBig="The PDF is over 10 MB. Save it at a smaller size."
          types={{ 'application/pdf': 'pdf' }}
          value={values.guide}
          onChange={(guide) => set({ guide })}
          onUploaded={(path) => uploaded.current.push(path)}
        />
      </div>
    </EntrySection>
  );
}

/** Only rendered on the full form, which has `pieces_per_set`. */
function PackHint() {
  const { control } = useFormContext();
  const pieces = Number(useWatch({ control, name: 'pieces_per_set' }));
  return pieces > 1 ? `Counted in sets (${pieces} pieces each), not single pieces.` : 'Leave empty if you do not know it.';
}

function MadeToOrder({
  on,
  selected,
  library: initialLibrary,
  onToggle,
  onSelect,
}: {
  on: boolean;
  selected: string[];
  library: LibraryShade[];
  onToggle: (on: boolean) => void;
  onSelect: (ids: string[]) => void;
}) {
  const [library, setLibrary] = useState(initialLibrary);
  const [refreshing, startRefresh] = useTransition();
  const labelId = useId();
  const shown = library.filter((s) => s.isActive || selected.includes(s.id));
  const full = selected.length >= MAX_SHADES_PER_PRODUCT;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <span id={labelId} className="text-sm font-semibold">
          Offer made-to-order colours
        </span>
        <Switch checked={on} onCheckedChange={onToggle} aria-labelledby={labelId} />
      </div>
      {on ? (
        <>
          {shown.length ? (
            <ul className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 md:grid-cols-3">
              {shown.map((s) => {
                const checked = selected.includes(s.id);
                return (
                  <li key={s.id}>
                    <label className="press flex min-h-14 cursor-pointer items-center gap-3 rounded-field border border-line bg-surface px-3 py-2 has-checked:border-primary has-checked:bg-tint">
                      <input
                        type="checkbox"
                        className="size-4 shrink-0 accent-primary"
                        checked={checked}
                        disabled={!checked && full}
                        onChange={() => onSelect(checked ? selected.filter((id) => id !== s.id) : [...selected, s.id])}
                      />
                      <ColourSwatch hex={s.hex} image={s.swatchUrl} size="tile" />
                      <span className="min-w-0 text-sm">
                        <span className="block truncate font-medium">{s.name}</span>
                        {s.isActive ? null : <span className="block text-xs text-muted">Switched off, not shown</span>}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted">The shade library is empty. Add shades first, then refresh this list.</p>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <span className="text-muted tabular-nums">{selected.length} selected</span>
            <Link href="/admin/products/shades" target="_blank" className="hit-44 font-semibold underline underline-offset-4">
              Manage shades (new tab)
            </Link>
            <Button
              variant="ghost"
              size="sm"
              className="hit-44"
              disabled={refreshing}
              onClick={() =>
                startRefresh(async () => {
                  const res = await runSafeAction(refreshShades);
                  if (res.ok) setLibrary(res.data);
                })
              }
            >
              {refreshing ? 'Refreshing…' : 'Refresh list'}
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}

function FileField({
  label,
  help,
  add,
  icon,
  accept,
  folder,
  max,
  tooBig,
  types,
  value,
  onChange,
  onUploaded,
}: {
  label: string;
  help: string;
  add: string;
  icon: React.ReactNode;
  accept: string;
  folder: 'videos' | 'manuals';
  max: number;
  tooBig: string;
  types: Record<string, string>;
  value: StoredFile | null;
  onChange: (file: StoredFile | null) => void;
  onUploaded: (path: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setError(null);
    const ext = types[file.type];
    if (!ext) return setError(`Choose ${folder === 'videos' ? 'an MP4 or WebM video' : 'a PDF'}.`);
    if (file.size > max) return setError(tooBig);
    setBusy(true);
    const path = `${folder}/${crypto.randomUUID()}/${fileSlug(file.name)}.${ext}`;
    try {
      const { error: failed } = await getBrowserClient()
        .storage.from(PRODUCT_FILES_BUCKET)
        .upload(path, file, { contentType: file.type, cacheControl: '31536000', upsert: false });
      if (failed) throw failed;
      onUploaded(path);
      onChange({ path, url: null });
    } catch {
      setError('The upload did not finish. Check the connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-2" data-uploading={busy ? '' : undefined}>
      <p className="text-sm font-semibold">{label}</p>
      {value ? (
        <div className="flex min-h-11 items-center gap-2 rounded-field border border-line px-3">
          <span className="shrink-0 text-muted [&>svg]:size-4">{icon}</span>
          {value.url ? (
            <a href={value.url} target="_blank" rel="noopener noreferrer" className="hit-44 min-w-0 flex-1 truncate text-sm underline underline-offset-4" translate="no">
              {fileNameOf(value.path)}
            </a>
          ) : (
            <span className="min-w-0 flex-1 truncate text-sm" translate="no">
              {fileNameOf(value.path)}
            </span>
          )}
          <button
            type="button"
            aria-label={`Remove ${label.toLowerCase()}`}
            onClick={() => onChange(null)}
            className="press-sm -mr-2 flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-tint hover:text-danger"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      ) : null}
      <Button variant="outline" className="self-start" aria-label={value && !busy ? `Replace ${label.toLowerCase()}` : undefined} disabled={busy} onClick={() => input.current?.click()}>
        <Upload aria-hidden /> {busy ? 'Uploading…' : value ? 'Replace' : add}
      </Button>
      <input
        ref={input}
        type="file"
        accept={accept}
        className="sr-only"
        tabIndex={-1}
        aria-label={add}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void upload(file);
        }}
      />
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : (
        <p className="text-xs text-muted">{help}</p>
      )}
    </div>
  );
}
