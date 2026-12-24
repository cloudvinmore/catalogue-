'use client';

import { useEffect, useId, useImperativeHandle, useRef, useState, useTransition } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';
import { Box, ChevronDown, FileText, Film, Upload, X } from 'lucide-react';
import Link from '@/components/app-link';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ModelPreview } from '@/components/model-preview';
import { Button } from '@/components/ui/button';
import { ColourSwatch } from '@/components/ui/colour-swatch';
import { Field, Input } from '@/components/ui/form';
import { RadioPills } from '@/components/ui/radio-pills';
import { Switch } from '@/components/ui/switch';
import { runSafeAction } from '@/lib/net-action';
import { FILE_FOLDER, UploadError, prepareProductFile, uploadProductFile, type ProductFileKind } from '@/lib/product-file-upload';
import {
  MAX_SHADES_PER_PRODUCT,
  fileNameOf,
  fileSlug,
  type EditExtras,
  type LibraryShade,
  type ModelPlacement,
  type StoredFile,
} from '@/lib/product-extras-shared';
import type { ActionResult } from '@/lib/utils';
import { EntrySection } from './details-fields';
import { discardProductFiles, saveProductExtras } from './extras-actions';
import { refreshShades } from './shades/actions';

/*
 * Migrations 057 and 064 on the add / edit screens. It keeps its own state (not part of the product form's schema) and the form calls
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

type Values = {
  moq: string;
  pack: string;
  madeToOrder: boolean;
  shadeIds: string[];
  video: StoredFile | null;
  guide: StoredFile | null;
  glb: StoredFile | null;
  usdz: StoredFile | null;
  placement: ModelPlacement;
};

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
  /** Video, guide and 3D model only (media people and the price-free editor). */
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
    glb: initial.model?.glb ?? null,
    usdz: initial.model?.usdz ?? null,
    placement: initial.model?.placement ?? 'floor',
  };
  const [values, setValues] = useState(start);
  const [saved, setSaved] = useState(start);
  const uploaded = useRef<string[]>([]);
  const set = (patch: Partial<Values>) => setValues((v) => ({ ...v, ...patch }));

  useImperativeHandle(ref, () => ({
    problem: () => (full && (badQty(values.moq) || badQty(values.pack)) ? 'MOQ and pieces per carton must be whole numbers from 1.' : null),
    save: async (productId) => {
      const was = saved;
      const patch: Record<string, unknown> = {};
      if (full) {
        if (values.moq.trim() !== was.moq) patch.moqQty = toQty(values.moq);
        if (values.pack.trim() !== was.pack) patch.packQty = toQty(values.pack);
        if (values.madeToOrder !== was.madeToOrder) patch.madeToOrder = values.madeToOrder;
        if (values.shadeIds.join() !== was.shadeIds.join()) patch.shadeIds = values.shadeIds;
      }
      if (values.video?.path !== was.video?.path) patch.videoPath = values.video?.path ?? null;
      if (values.guide?.path !== was.guide?.path) patch.guidePath = values.guide?.path ?? null;
      if (values.glb?.path !== was.glb?.path) patch.modelGlbPath = values.glb?.path ?? null;
      if (values.usdz?.path !== was.usdz?.path) patch.modelUsdzPath = values.usdz?.path ?? null;
      if (values.placement !== was.placement) patch.modelPlacement = values.placement;
      if (!Object.keys(patch).length) {
        const kept = [values.video, values.guide, values.glb, values.usdz].map((f) => f?.path);
        if (uploaded.current.length) await discardProductFiles(uploaded.current.filter((p) => !kept.includes(p)));
        uploaded.current = [];
        return { ok: true };
      }
      const res = await runSafeAction(() => saveProductExtras({ id: productId, uploaded: uploaded.current, ...patch }));
      if (res.ok) {
        setSaved({ ...values, moq: values.moq.trim(), pack: values.pack.trim() });
        uploaded.current = [];
      }
      return res;
    },
    discard: async () => {
      if (uploaded.current.length) await discardProductFiles(uploaded.current);
    },
  }));

  return (
    <EntrySection title={full ? 'Order details and media' : 'Video, assembly guide and 3D model'}>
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
          help={'MP4, MOV or WebM, up to 25\u00a0MB.'}
          add="Add video"
          icon={<Film aria-hidden />}
          accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
          kind="video"
          value={values.video}
          unsaved={values.video?.path !== saved.video?.path}
          onChange={(video) => set({ video })}
          onUploaded={(path) => uploaded.current.push(path)}
        />
        <FileField
          label="Assembly guide"
          help={'PDF, up to 10\u00a0MB.'}
          add="Add PDF"
          icon={<FileText aria-hidden />}
          accept="application/pdf,.pdf"
          kind="guide"
          value={values.guide}
          unsaved={values.guide?.path !== saved.guide?.path}
          onChange={(guide) => set({ guide })}
          onUploaded={(path) => uploaded.current.push(path)}
        />
      </div>
      {initial.model ? <ModelFields values={values} saved={saved} set={set} onUploaded={(path) => uploaded.current.push(path)} /> : null}
    </EntrySection>
  );
}

/** The 3D model, where it stands in a room, and the optional file for iPhone. The same for everyone who may add product files. */
function ModelFields({ values, saved, set, onUploaded }: { values: Values; saved: Values; set: (patch: Partial<Values>) => void; onUploaded: (path: string) => void }) {
  const [more, setMore] = useState(Boolean(values.usdz));
  const moreId = useId();
  useLeaveWarning(values.placement !== saved.placement);

  return (
    <div className="flex flex-col gap-4 border-t border-line pt-5">
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <FileField
          label="3D model"
          help={'GLB, up to 25\u00a0MB. People can turn it on the product page and place it in their room at its real size.'}
          add="Add 3D model"
          icon={<Box aria-hidden />}
          accept=".glb,model/gltf-binary"
          kind="glb"
          placement={values.placement}
          value={values.glb}
          unsaved={values.glb?.path !== saved.glb?.path}
          // The iPhone file belongs to the model it was made from: a new model, or none, leaves it behind.
          onChange={(glb) => set({ glb, usdz: null })}
          onUploaded={onUploaded}
          confirmRemove={{ title: 'Remove 3D model?', text: 'View in 3D and View in your room disappear from the product page once you save.' }}
        />
        {values.glb ? (
          <div className="flex min-w-0 flex-col gap-4">
            <RadioPills
              name="model-placement"
              legend="Where it goes in a room"
              value={values.placement}
              options={[
                { value: 'floor', label: 'Floor' },
                { value: 'wall', label: 'Wall' },
              ]}
              onChange={(placement) => set({ placement: placement as ModelPlacement })}
            />
            <div className="flex flex-col gap-3">
              <button
                type="button"
                aria-expanded={more}
                aria-controls={moreId}
                onClick={() => setMore((v) => !v)}
                className="flex min-h-11 items-center gap-1.5 self-start text-sm font-semibold text-ink-2 transition-colors hover:text-ink"
              >
                iPhone file (optional)
                <ChevronDown className={`size-4 transition-transform motion-reduce:transition-none ${more ? 'rotate-180' : ''}`} aria-hidden />
              </button>
              <div id={moreId} hidden={!more}>
                <FileField
                  label="iPhone and iPad file"
                  help="iPhone and iPad already work from the .glb file. Add a .usdz file only if you want the room view to open faster there."
                  add="Add .usdz"
                  icon={<Box aria-hidden />}
                  accept=".usdz,model/vnd.usdz+zip"
                  kind="usdz"
                  value={values.usdz}
                  unsaved={values.usdz?.path !== saved.usdz?.path}
                  onChange={(usdz) => set({ usdz })}
                  onUploaded={onUploaded}
                />
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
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
            <p className="text-sm text-muted">There are no made-to-order colours yet. Add them first, then refresh this list.</p>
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

/** The browser's own "leave this page?" prompt while something would be lost. In-app links do not raise it. */
function useLeaveWarning(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [active]);
}

function FileField({
  label,
  help,
  add,
  icon,
  accept,
  kind,
  placement = 'floor',
  value,
  unsaved,
  onChange,
  onUploaded,
  confirmRemove,
}: {
  label: string;
  help: string;
  add: string;
  icon: React.ReactNode;
  accept: string;
  kind: ProductFileKind;
  /** 3D model only: how the preview sets it down. */
  placement?: ModelPlacement;
  value: StoredFile | null;
  /** Differs from what the product holds: it is lost if the form is not saved. */
  unsaved: boolean;
  onChange: (file: StoredFile | null) => void;
  onUploaded: (path: string) => void;
  /** Ask before removing, in these words. */
  confirmRemove?: { title: string; text: string };
}) {
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  /** null = idle; 'checking' = testing the file before it is sent; a number = percentage sent. */
  const [progress, setProgress] = useState<'checking' | number | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Uploaded, but heavier than it should be. */
  const [hint, setHint] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  /** The clip or model just uploaded, shown from this device: it has no signed link yet. */
  const [local, setLocal] = useState<{ path: string; url: string } | null>(null);
  const busy = progress !== null;
  const shown = value ? (value.url ?? (local?.path === value.path ? local.url : null)) : null;
  const preview = kind === 'video' ? shown : null;

  // "product video" inside a sentence, but "3D model" and "iPhone" keep their capitals.
  const spoken = kind === 'video' || kind === 'guide' ? label.toLowerCase() : label;
  const note = busy || !unsaved ? null : value ? 'Uploaded. Save the product to keep it.' : 'Removed. Save the product to keep this change.';

  useLeaveWarning(busy || unsaved);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!local) return;
    return () => URL.revokeObjectURL(local.url);
  }, [local]);

  async function upload(file: File) {
    const controller = new AbortController();
    request.current = controller;
    setError(null);
    setHint(null);
    setProgress('checking');
    try {
      const prepared = await prepareProductFile(file, kind);
      if (controller.signal.aborted) return;
      if (prepared.error !== undefined) return setError(prepared.error);
      const path = `${FILE_FOLDER[kind]}/${crypto.randomUUID()}/${fileSlug(file.name)}.${prepared.ext}`;
      setProgress(0);
      await uploadProductFile(path, prepared.blob, setProgress, controller.signal);
      onUploaded(path);
      if (kind === 'video' || kind === 'glb') setLocal({ path, url: URL.createObjectURL(prepared.blob) });
      setHint(prepared.hint ?? null);
      onChange({ path, url: null });
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error(`[product-${kind}] upload failed`, err instanceof UploadError ? err.detail : err);
      setError(err instanceof UploadError ? err.message : 'Unable to upload the file. Please try again.');
    } finally {
      setProgress(null);
    }
  }

  function remove() {
    setAsking(false);
    setError(null);
    setHint(null);
    onChange(null);
  }

  return (
    <div className="flex min-w-0 flex-col gap-2" data-uploading={busy ? '' : undefined}>
      <p className="text-sm font-semibold">{label}</p>
      {preview ? (
        <video
          key={preview}
          src={preview}
          controls
          muted
          playsInline
          preload="metadata"
          aria-label={`Preview of the ${label.toLowerCase()}`}
          className="aspect-video w-full rounded-field border border-line bg-scrim object-contain"
        />
      ) : null}
      {kind === 'glb' && shown ? <ModelPreview key={shown} src={shown} placement={placement} name={label} waitForTap={!shown.startsWith('blob:')} /> : null}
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
            aria-label={`Remove ${spoken}`}
            disabled={busy}
            onClick={() => (confirmRemove ? setAsking(true) : remove())}
            className="press-sm -mr-2 flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-tint hover:text-danger disabled:opacity-40"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      ) : null}
      {/* Always mounted, so screen readers hear the note when it appears. */}
      <p role="status" className={note ? 'text-sm font-medium' : 'sr-only'}>
        {note}
      </p>
      {hint && value && !busy ? <p className="text-sm text-pretty text-gold-ink">{hint}</p> : null}
      <Button variant="outline" className="self-start" aria-label={value && !busy ? `Replace ${spoken}` : undefined} disabled={busy} onClick={() => input.current?.click()}>
        <Upload aria-hidden /> {progress === 'checking' ? 'Checking…' : busy ? 'Uploading…' : value ? 'Replace' : add}
      </Button>
      {typeof progress === 'number' ? (
        <div className="flex items-center gap-3">
          <div
            role="progressbar"
            aria-label={`${label} upload`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-tint"
          >
            <div className="h-full origin-left bg-primary transition-transform motion-reduce:transition-none" style={{ transform: `scaleX(${progress / 100})` }} />
          </div>
          <span className="w-10 shrink-0 text-right text-xs text-muted tabular-nums">{progress}%</span>
        </div>
      ) : null}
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
      {confirmRemove ? (
        <ConfirmDialog open={asking} onClose={() => setAsking(false)} onConfirm={remove} title={confirmRemove.title} confirmLabel="Remove">
          <p>{confirmRemove.text}</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
