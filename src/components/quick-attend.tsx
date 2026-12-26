'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight, Loader2, Plus, Search } from 'lucide-react';
import { recentCustomers, startCustomerSession } from '@/app/(internal)/customers/actions';
import { toCustomerRow, useCustomerSearch, type CustomerHit } from '@/components/caller-card';
import { CatalogueChoice } from '@/components/catalogue-choice';
import { SegmentBadge } from '@/components/customer-badges';
import { showFlash } from '@/components/flash';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Monogram } from '@/components/monogram';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { ErrorNotice } from '@/components/ui/notice';
import { SkeletonRows } from '@/components/ui/skeleton';
import { VisitLockNotice, VisitLockPill } from '@/components/visit-lock';
import { formatMobile, PREFILL_MOBILE_KEY, SEGMENT_SHORT, SESSION_BRANDS, type SessionBrand } from '@/lib/customer-shared';
import { runSafeAction } from '@/lib/net-action';

type Purpose = 'attend' | 'quote';

const WORDS: Record<Purpose, { title: string; note: string; go: string }> = {
  attend: { title: 'Attend customer', note: 'Find a customer or choose a recent one.', go: 'Attend' },
  quote: { title: 'New quotation', note: 'Choose the customer it is for.', go: 'Open catalogue' },
};

/**
 * Attending a customer without leaving the page: find them (name, mobile or GSTIN) or take a recent one, check the catalogue they
 * will see (their last one is already chosen), and go straight to it. For a quotation the same steps lead to their open draft
 * when there is one. What is typed travels in POST bodies only (`useCustomerSearch`), never in a URL.
 */
export function QuickAttendDialog({ open, onClose, purpose, canQuote }: { open: boolean; onClose: () => void; purpose: Purpose; canQuote: boolean }) {
  const router = useRouter();
  const words = WORDS[purpose];
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState<CustomerHit[] | null>(null);
  const [recentError, setRecentError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [picked, setPicked] = useState<CustomerHit | null>(null);
  const [brand, setBrand] = useState<SessionBrand>('BOTH');
  const [error, setError] = useState<string | null>(null);
  const [going, setGoing] = useState<'catalogue' | 'draft' | null>(null);
  const [pending, start] = useTransition();
  const search = useCustomerSearch(query, open);
  const typing = search.typed.kind !== 'none';

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setPicked(null);
    setError(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setRecentError(null);
    void runSafeAction(recentCustomers).then((res) => {
      if (!live) return;
      if (res.ok) setRecent(res.data.map(toCustomerRow));
      else setRecentError(res.error);
    });
    return () => {
      live = false;
    };
  }, [open, attempt]);

  function pick(hit: CustomerHit) {
    setError(null);
    setBrand(hit.brand && SESSION_BRANDS.includes(hit.brand) ? hit.brand : 'BOTH');
    setPicked(hit);
  }

  function begin(hit: CustomerHit, draftId?: string) {
    setError(null);
    setGoing(draftId ? 'draft' : 'catalogue');
    start(async () => {
      const res = await runSafeAction(() => startCustomerSession(hit.id, brand, { next: draftId ? `/orders/${draftId}` : '/catalogue' }));
      if (!res.ok) return setError(res.error);
      showFlash(`Now attending ${hit.business || hit.name}`);
      onClose();
      router.push(res.data.redirect);
    });
  }

  function addNew() {
    // A typed mobile reaches the form through this tab's storage, never the URL.
    if (search.typed.kind === 'mobile') sessionStorage.setItem(PREFILL_MOBILE_KEY, search.typed.value);
    else sessionStorage.removeItem(PREFILL_MOBILE_KEY);
    onClose();
    router.push('/customers/new?next=/catalogue');
  }

  const draft = canQuote ? (picked?.caller?.openDraft ?? null) : null;
  const rows = typing ? search.rows : (recent ?? []);
  const loading = typing ? search.looking && !search.rows.length : !recent && !recentError;
  const spin = (which: 'catalogue' | 'draft') => (pending && going === which ? <Loader2 className="animate-spin" aria-hidden /> : null);

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title={words.title}
      note={picked ? undefined : words.note}
      mobileFullScreen
      busy={pending}
      focusSelector={null}
      className="sm:min-h-[34rem]"
      footer={
        picked ? (
          picked.lock ? (
            <Button variant="outline" className="w-full" onClick={() => setPicked(null)}>
              Choose someone else
            </Button>
          ) : (
            <DialogActions className="sm:flex-col-reverse sm:[&>*]:w-full">
              {draft ? (
                <>
                  <Button variant="outline" disabled={pending} onClick={() => begin(picked)}>
                    {spin('catalogue')} {purpose === 'quote' ? 'Browse catalogue' : words.go}
                  </Button>
                  <Button disabled={pending} onClick={() => begin(picked, draft.id)}>
                    {spin('draft')} Continue draft
                    <span className="font-medium tabular-nums opacity-85">
                      ({draft.itemCount} {draft.itemCount === 1 ? 'item' : 'items'})
                    </span>
                  </Button>
                </>
              ) : (
                <Button disabled={pending} onClick={() => begin(picked)}>
                  {spin('catalogue')} {words.go}
                </Button>
              )}
            </DialogActions>
          )
        ) : (
          <Button variant="outline" className="w-full" onClick={addNew}>
            <Plus aria-hidden /> Add new customer
          </Button>
        )
      }
    >
      {picked ? (
        <div className="flex flex-col gap-5">
          <button type="button" disabled={pending} onClick={() => setPicked(null)} className="-mt-2 -ml-1.5 inline-flex min-h-11 items-center gap-1 self-start pr-2 text-sm font-medium text-ink-2 transition-colors hover:text-ink">
            <ChevronLeft className="size-5" aria-hidden /> All customers
          </button>
          <div className="-mt-2 flex items-start gap-3">
            <Monogram name={picked.business || picked.name} />
            <div className="min-w-0">
              <p className="text-lg leading-snug font-semibold break-words text-ink">{picked.business || picked.name}</p>
              <p className="mt-0.5 text-sm break-words text-ink-2 tabular-nums">
                {picked.business ? `${picked.name} · ` : ''}
                {formatMobile(picked.mobile)}
              </p>
              <span className="mt-2 inline-flex">
                <SegmentBadge segment={picked.segment} short />
              </span>
            </div>
          </div>
          {picked.lock ? (
            <VisitLockNotice lock={picked.lock} />
          ) : (
            <div className="flex flex-col gap-2.5">
              <div>
                <p className="text-sm font-semibold text-ink">Catalogue to present</p>
                <p className="mt-0.5 text-[13px] text-muted">They see only this one until you finish.</p>
              </div>
              <CatalogueChoice value={brand} onChange={setBrand} disabled={pending} />
            </div>
          )}
          {error ? <Alert tone="error">{error}</Alert> : null}
        </div>
      ) : (
        <>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              enterKeyHint="search"
              autoComplete="off"
              placeholder="Name, mobile or GSTIN"
              aria-label="Search customers by name, mobile or GSTIN"
              className="h-12 w-full rounded-full border border-field bg-surface pr-4 pl-12 text-base text-ink transition-[border-color,box-shadow] duration-200 placeholder:text-muted hover:border-ink/30 focus-visible:border-primary focus-visible:shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_14%,transparent)] focus-visible:outline-none"
            />
          </div>

          <section aria-label={typing ? 'Matching customers' : 'Recent customers'} aria-busy={loading} className="flex flex-col gap-1.5">
            {rows.length || loading ? <h3 className="text-[13px] font-medium text-muted">{typing ? 'Matching customers' : 'Recent customers'}</h3> : null}
            {loading ? <SkeletonRows count={4} thumb={false} label="Loading customers" /> : null}
            {(typing ? search.error : recentError) ? (
              <ErrorNotice title={(typing ? search.error : recentError) as string} onRetry={typing ? search.retry : () => setAttempt((n) => n + 1)}>
                Check your connection, then select Retry.
              </ErrorNotice>
            ) : null}
            {rows.length ? (
              <ul className="-mx-2 flex flex-col">
                {rows.map((r) => (
                  <li key={r.id} className="border-line not-first:border-t">
                    <button type="button" onClick={() => pick(r)} className="flex min-h-16 w-full items-center gap-3 rounded-field px-2 py-2.5 text-left transition-colors hover:bg-tint/60 focus-visible:-outline-offset-2">
                      <Monogram name={r.business || r.name} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold text-ink">{r.business || r.name}</span>
                        <span className="mt-0.5 block truncate text-[13px] text-ink-2 tabular-nums">
                          {formatMobile(r.mobile)}
                          {r.business ? ` · ${r.name}` : ''}
                          {` · ${SEGMENT_SHORT[r.segment]}`}
                        </span>
                        {r.lock ? <VisitLockPill lock={r.lock} className="mt-1.5" /> : null}
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {typing && search.searched && !search.looking && !search.error && !rows.length ? (
              <p role="status" className="py-6 text-center text-sm break-words text-ink-2">
                {search.typed.kind === 'mobile' ? 'No customer has this number. Add them below and it is filled in for you.' : search.typed.kind === 'gstin' ? 'No customer has this GSTIN.' : `No customer found for “${query.trim()}”.`}
              </p>
            ) : null}
            {!typing && recent && !recent.length ? <p className="py-6 text-center text-sm text-ink-2">No customers yet. Add the first one below.</p> : null}
          </section>
        </>
      )}
    </FloatingDialog>
  );
}
