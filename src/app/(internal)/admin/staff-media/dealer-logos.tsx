'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { ImageUp, Loader2, Store, Trash2 } from 'lucide-react';
import { Pills } from '@/components/filter-pills';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { SearchField } from '@/components/search-field';
import { DialogActions, FloatingDialog, useFooterSlot } from '@/components/floating-dialog';
import { StatusDot } from '@/components/ledger';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input, Textarea } from '@/components/ui/form';
import { brandNames, type DealerBrandingFirm } from '@/lib/dealer/shared';
import { uploadDealerLogo } from '@/lib/images/staff-photo';
import { monogram } from '@/lib/qr/monogram';
import { matchesWords, searchKey, searchWords } from '@/lib/search-normalize';
import { cn } from '@/lib/utils';
import { saveDealerBranding } from './actions';

const FILTERS = ['All', 'Missing logo', 'Has logo'] as const;
type Filter = (typeof FILTERS)[number];
const matches = (f: DealerBrandingFirm, filter: Filter) => filter === 'All' || (filter === 'Has logo') === !!f.logo_path;

/** The firm's mark, shown whole on white; a firm without one shows its initials inside a dashed frame. */
function Mark({ firm, src, className }: { firm: string; src: string | null; className?: string }) {
  return (
    <span className={cn('grid place-items-center overflow-hidden rounded-card border bg-surface', src ? 'border-line' : 'border-dashed border-line-strong', className)}>
      {src ? (
        <img src={src} alt="" loading="lazy" className="size-full object-contain p-3" />
      ) : (
        <span aria-hidden className="font-display text-3xl font-bold text-muted">
          {monogram(firm)}
        </span>
      )}
    </span>
  );
}

/**
 * Dealer firms and their logos, for media people and the owner. Branding only: no price, price option, phone number or
 * approval appears here (marketing_list_dealer_firms returns none). `queue`: the Pending list, where every row still needs a
 * logo and the search and filters are left out.
 */
export function DealerLogos({ firms, queue = false }: { firms: DealerBrandingFirm[]; queue?: boolean }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('All');
  const [editing, setEditing] = useState<string | null>(null);

  const words = searchWords(q);
  const found = words.length ? firms.filter((f) => matchesWords(searchKey([f.name, f.dealer_code, f.city]), words)) : firms;
  const shown = queue ? firms : found.filter((f) => matches(f, filter));
  const counts = Object.fromEntries(FILTERS.map((f) => [f, found.filter((d) => matches(d, f)).length]));
  const firm = firms.find((f) => f.id === editing) ?? null;
  // The dialog keeps its content for the 160 ms it takes to leave, so keep showing the last firm until it is gone.
  const [last, setLast] = useState(firm);
  if (firm && firm !== last) setLast(firm);
  const lingering = firm ?? last;
  const [busy, setBusy] = useState(false);
  const { slot, el } = useFooterSlot();

  return (
    <div className="flex flex-col gap-4">
      {queue ? null : (
        <div className="flex flex-col gap-2">
          <div className="max-w-xl">
            <SearchField name="dealer-search" label="Search by firm, Partner ID or city" placeholder="Firm, Partner ID or city…" value={q} onChange={setQ} />
          </div>
          <Pills label="Logo" value={filter} options={FILTERS} counts={counts} onChange={setFilter} />
        </div>
      )}

      {!shown.length ? (
        <EmptyState icon={<Store />} title={firms.length ? 'No dealer matches' : 'No approved dealers yet'}>
          {firms.length ? null : 'A firm appears here once INDFURN approves it.'}
        </EmptyState>
      ) : queue ? (
        <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
          {shown.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-5">
              <Mark firm={f.name} src={null} className="size-12 [&>span]:text-base" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold break-words">{f.name}</span>
                <span className="block text-xs break-words text-muted">
                  <span translate="no" className="tabular-nums text-ink-2">
                    {f.dealer_code}
                  </span>
                  {f.city ? ` · ${f.city}` : ''}
                </span>
              </span>
              <Button size="sm" variant="outline" className="hit-44" onClick={() => setEditing(f.id)} aria-haspopup="dialog">
                <ImageUp aria-hidden /> Add logo
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-4 lg:grid-cols-4">
          {shown.map((f, i) => (
            <li key={f.id} className="stagger-in flex" style={{ '--i': Math.min(i, 12) } as React.CSSProperties}>
              <button type="button" onClick={() => setEditing(f.id)} aria-haspopup="dialog" className="press group flex w-full min-w-0 flex-col gap-2.5 text-left">
                <Mark firm={f.name} src={f.logoUrl} className="aspect-[3/2] w-full" />
                <span className="flex min-w-0 flex-col gap-0.5 px-0.5">
                  <span className="truncate text-sm font-semibold text-ink transition-colors group-hover:text-primary">{f.name}</span>
                  <span className="truncate text-xs text-muted">
                    <span translate="no" className="tabular-nums text-ink-2">
                      {f.dealer_code}
                    </span>
                    {f.city ? ` · ${f.city}` : ''}
                  </span>
                  <StatusDot dot={f.logo_path ? 'bg-ok' : 'bg-gold'} className="mt-1">
                    {f.logo_path ? 'Logo ready' : 'Missing logo'}
                  </StatusDot>
                </span>
                <span className="sr-only">Edit logo and address</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <FloatingDialog
        open={!!firm}
        onClose={() => setEditing(null)}
        title={lingering?.name ?? 'Dealer'}
        note={lingering ? [lingering.dealer_code, brandNames(lingering.allowed_brands), lingering.status === 'SUSPENDED' ? 'Suspended' : null].filter(Boolean).join(' · ') : undefined}
        size="md"
        focusSelector={null}
        busy={busy}
        footer={slot}
      >
        {lingering ? (
          <Editor
            key={lingering.id}
            firm={lingering}
            footerEl={el}
            onClose={() => setEditing(null)}
            onBusyChange={setBusy}
            onSaved={() => {
              setEditing(null);
              showFlash(`Saved for ${lingering.name}`);
              refreshPendingCounts();
              router.refresh();
            }}
          />
        ) : null}
      </FloatingDialog>
    </div>
  );
}

function Editor({ firm, footerEl, onClose, onBusyChange, onSaved }: { firm: DealerBrandingFirm; footerEl: HTMLElement | null; onClose: () => void; onBusyChange: (busy: boolean) => void; onSaved: () => void }) {
  const formId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [city, setCity] = useState(firm.city ?? '');
  const [address, setAddress] = useState(firm.address ?? '');
  // undefined = keep the current logo, null = remove it, a File = replace it. Nothing is written until Save.
  const [logo, setLogo] = useState<File | null | undefined>(undefined);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  useEffect(() => {
    onBusyChange(busy);
    return () => onBusyChange(false);
  }, [busy, onBusyChange]);

  useEffect(() => {
    if (!logo) return setPreview(null);
    const url = URL.createObjectURL(logo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [logo]);

  const src = logo === undefined ? firm.logoUrl : preview;
  const dirty = logo !== undefined || city !== (firm.city ?? '') || address !== (firm.address ?? '');

  function save(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    start(async () => {
      try {
        let logoPath = logo === null ? null : firm.logo_path;
        if (logo) {
          logoPath = await uploadDealerLogo(firm.id, logo);
          if (!logoPath) return setError('The logo did not upload. Try a different picture.');
        }
        const res = await saveDealerBranding({ orgId: firm.id, logoPath, city, address });
        if (res.ok) onSaved();
        else setError(res.error);
      } catch {
        setError('That did not save. Check the connection and try again.');
      }
    });
  }

  return (
    <form id={formId} onSubmit={save} className="flex flex-col gap-4">
      <Mark firm={firm.name} src={src} className="aspect-[3/2] w-full" />
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}>
          <ImageUp aria-hidden /> {src ? 'Replace logo' : 'Upload logo'}
        </Button>
        {src ? (
          <Button variant="ghost" disabled={busy} onClick={() => setLogo(firm.logo_path ? null : undefined)}>
            <Trash2 aria-hidden /> Remove logo
          </Button>
        ) : null}
        {logo !== undefined ? (
          <Button variant="ghost" disabled={busy} onClick={() => setLogo(undefined)}>
            Undo
          </Button>
        ) : null}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) setLogo(file);
        }}
      />
      <Field label="City">
        <Input name="city" autoComplete="off" maxLength={80} value={city} onChange={(e) => setCity(e.target.value)} />
      </Field>
      <Field label="Address">
        <Textarea name="address" autoComplete="off" maxLength={300} rows={3} value={address} onChange={(e) => setAddress(e.target.value)} />
      </Field>
      <p className="text-xs text-pretty text-muted">The dealer sees the logo, city and address on their account. They cannot change them.</p>
      {footerEl
        ? createPortal(
            <div className="flex flex-col gap-3">
              {error ? <Alert tone="error">{error}</Alert> : null}
              <DialogActions>
                <Button variant="outline" disabled={busy} onClick={onClose}>
                  Cancel
                </Button>
                <Button type="submit" form={formId} disabled={busy || !dirty}>
                  {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} {busy ? 'Saving…' : 'Save'}
                </Button>
              </DialogActions>
            </div>,
            footerEl,
          )
        : null}
    </form>
  );
}
