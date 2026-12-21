'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { ChevronRight, FileText, Loader2, UserPlus } from 'lucide-react';
import { createCustomerAndStartVisit } from '@/app/(internal)/customers/actions';
import { startQuoteFromShortlist } from '@/app/(internal)/orders/actions';
import { SegmentBadge } from '@/components/customer-badges';
import { showFlash } from '@/components/flash';
import { DialogActions, useFooterSlot } from '@/components/floating-dialog';
import { readCustomerQuery } from '@/components/phone-order-sheet';
import { Sheet } from '@/components/sheet';
import { VisitLockPill } from '@/components/visit-lock';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { runSafeAction } from '@/lib/net-action';
import type { ShortlistItem } from '@/lib/catalogue-shared';
import { SEGMENT_LABEL, SEGMENTS, SESSION_BRANDS, type CustomerMatch, type Segment, type SessionBrand, type VisitLock } from '@/lib/customer-shared';
import { fetchJson } from '@/lib/net';
import { cn } from '@/lib/utils';

type Found = { id: string; name: string; business: string | null; mobile: string; segment: Segment; lock: VisitLock | null; brand?: string };

/**
 * "Make quotation": with a customer in session, one tap; otherwise pick the customer (or add them in four fields) first.
 * Only product and colour ids go to the server: it picks the price from the customer's own record.
 */
export function MakeQuotation({ items, customerName, compact = false }: { items: ShortlistItem[]; customerName: string | null; compact?: boolean }) {
  const router = useRouter();
  const [picking, setPicking] = useState(false);
  // "Add customer" is a step of the same sheet: its buttons sit in the sheet's pinned footer.
  const [adding, setAdding] = useState(false);
  const footer = useFooterSlot();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function quote(customerId?: string, brand?: string) {
    setError(null);
    start(async () => {
      const res = await runSafeAction(() => startQuoteFromShortlist({ customerId, brand: SESSION_BRANDS.find((b) => b === brand) as SessionBrand | undefined, items: items.map((i) => ({ productId: i.id, variantId: i.variantId })) }));
      if (!res.ok) {
        setError(res.error);
        if (compact && !picking) showFlash(res.error);
        return;
      }
      const { added, already, skipped, outOfStock, redirect } = res.data;
      showFlash(
        [
          added ? `Added ${added} to the quote.` : '',
          already ? `${already} already on it.` : '',
          outOfStock ? `${outOfStock} out of stock (advance order).` : '',
          skipped ? `${skipped} could not be ordered today.` : '',
        ]
          .filter(Boolean)
          .join(' '),
      );
      setPicking(false);
      router.push(redirect);
    });
  }

  const label = pending ? 'Making quote…' : compact ? 'Make quotation' : customerName ? `Make quotation for ${customerName}` : 'Make quotation';

  return (
    <>
      <button
        type="button"
        onClick={() => (customerName ? quote() : setPicking(true))}
        disabled={pending}
        aria-haspopup={customerName ? undefined : 'dialog'}
        className={cn(
          'press inline-flex min-w-0 items-center justify-center gap-1.5 rounded-full bg-primary font-semibold whitespace-nowrap text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-60',
          compact ? 'h-11 px-3 text-xs' : 'h-12 w-full px-5 text-sm',
        )}
      >
        {pending ? <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden /> : compact ? null : <FileText className="size-4 shrink-0" aria-hidden />}
        <span className="truncate">{label}</span>
      </button>
      {!compact && error && !picking ? <Alert tone="error">{error}</Alert> : null}
      <Sheet
        open={picking}
        onClose={() => {
          setPicking(false);
          setAdding(false);
        }}
        busy={pending}
        title="Who is the quote for?"
        note={`${items.length} ${items.length === 1 ? 'piece' : 'pieces'}, one of each. Change quantities on the draft.`}
        footer={adding ? footer.slot : undefined}
      >
        <CustomerPick pending={pending} onPick={quote} error={error} adding={adding} setAdding={setAdding} footerEl={footer.el} />
      </Sheet>
    </>
  );
}

/** Search an existing customer (POST bodies only) or add one; either way ends in `onPick`. */
function CustomerPick({ pending, onPick, error, adding, setAdding, footerEl }: { pending: boolean; onPick: (customerId?: string, brand?: string) => void; error: string | null; adding: boolean; setAdding: (adding: boolean) => void; footerEl: HTMLElement | null }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Found[]>([]);
  const [searched, setSearched] = useState('');
  const [searchError, setSearchError] = useState(false);
  const sequence = useRef(0);
  const typed = readCustomerQuery(query);
  const key = `${typed.kind}|${typed.value}`;

  useEffect(() => {
    const [kind, value] = key.split('|');
    const mine = ++sequence.current;
    setSearchError(false);
    if (kind === 'none') {
      setResults([]);
      setSearched('');
      return;
    }
    const t = setTimeout(async () => {
      try {
        const lookup = kind !== 'name';
        const res = await fetchJson(lookup ? '/api/customers/lookup' : '/api/customers/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-idempotent': '1' },
          body: JSON.stringify(lookup ? { [kind]: value } : { q: value }),
        });
        if (!res.ok) throw new Error();
        const body = (await res.json()) as { match?: CustomerMatch | null; results?: Found[] };
        if (mine !== sequence.current) return;
        const m = body.match;
        setResults(m ? [{ id: m.id, name: m.full_name, business: m.business_name, mobile: m.mobile_number, segment: m.segment, lock: m.lock, brand: m.default_brand_view }] : (body.results ?? []).slice(0, 6));
        setSearched(key);
      } catch {
        if (mine === sequence.current) setSearchError(true);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [key]);

  if (adding) return <QuickAdd mobile={typed.kind === 'mobile' ? typed.value : ''} pending={pending} onPick={onPick} onBack={() => setAdding(false)} error={error} footerEl={footerEl} />;

  return (
    <div className="flex flex-col gap-3">
      <Input type="search" autoComplete="off" spellCheck={false} enterKeyHint="search" aria-label="Customer name, mobile or GSTIN" placeholder="Customer name, mobile or GSTIN" value={query} onChange={(e) => setQuery(e.target.value)} className="h-12 text-base" />
      {error ? <Alert tone="error">{error}</Alert> : null}
      {searchError ? <Alert tone="error">The search did not reach the server. Check the Wi-Fi and type again.</Alert> : null}
      <div aria-live="polite">
        {results.length ? (
          <ul className="flex flex-col gap-2">
            {results.map((r) => (
              <li key={r.id}>
                <button type="button" disabled={pending || Boolean(r.lock)} onClick={() => onPick(r.id, r.brand)} className="press flex min-h-14 w-full items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-2.5 text-left transition-colors hover:bg-tint disabled:opacity-60">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-ink">{r.business || r.name}</span>
                    <span className="block truncate text-xs text-muted tabular-nums">
                      {r.business ? `${r.name} · ` : ''}
                      {r.mobile}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {r.lock ? <VisitLockPill lock={r.lock} className="max-w-[11rem]" /> : null}
                    <SegmentBadge segment={r.segment} short />
                    <ChevronRight className="size-4 text-muted" aria-hidden />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : searched === key && key !== 'none|' ? (
          <p className="text-sm text-muted">No customer found for “{query.trim()}”.</p>
        ) : null}
      </div>
      <Button type="button" variant="outline" onClick={() => setAdding(true)} disabled={pending}>
        <UserPlus aria-hidden /> Add customer
      </Button>
    </div>
  );
}

/** The four things a quote needs; the rest of the profile is completed later from Customers. */
function QuickAdd({ mobile, pending, onPick, onBack, error, footerEl }: { mobile: string; pending: boolean; onPick: (customerId?: string) => void; onBack: () => void; error: string | null; footerEl: HTMLElement | null }) {
  const [name, setName] = useState('');
  const [number, setNumber] = useState(mobile);
  const [segment, setSegment] = useState<Segment>('RETAIL');
  const [business, setBusiness] = useState('');
  const [problem, setProblem] = useState<{ message: string; existingId?: string } | null>(null);
  const [saving, start] = useTransition();
  const busy = saving || pending;
  const formId = useId();

  function save(e: React.FormEvent) {
    e.preventDefault();
    setProblem(null);
    start(async () => {
      const res = await runSafeAction(() =>
        createCustomerAndStartVisit({
          full_name: name,
          mobile_number: number,
          segment,
          business_name: business,
          brand: 'BOTH',
          note: '',
          channel: 'SHOWROOM',
          profile_complete: false,
        }),
      );
      if (!res.ok) return setProblem({ message: res.error, existingId: 'existingId' in res ? res.existingId : undefined });
      onPick(); // the visit just started is the one the server will use
    });
  }

  return (
    <form id={formId} onSubmit={save} className="flex flex-col gap-3">
      <Field label="Name">
        <Input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} autoComplete="off" autoFocus />
      </Field>
      <Field label="Mobile">
        <Input type="tel" inputMode="tel" value={number} onChange={(e) => setNumber(e.target.value)} required maxLength={16} autoComplete="off" />
      </Field>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-[13px] font-semibold text-ink-2">Customer type</legend>
        <div className="grid grid-cols-2 gap-1.5">
          {SEGMENTS.map((s) => (
            <label
              key={s}
              className={cn(
                'press-sm flex min-h-11 cursor-pointer items-center justify-center rounded-field border px-2 text-center text-xs font-semibold has-focus-visible:outline-2 has-focus-visible:outline-primary',
                segment === s ? 'border-primary bg-primary text-on-primary' : 'border-line bg-paper text-ink-2',
              )}
            >
              <input type="radio" name="quote-segment" value={s} checked={segment === s} onChange={() => setSegment(s)} className="sr-only" />
              {SEGMENT_LABEL[s]}
            </label>
          ))}
        </div>
      </fieldset>
      <Field label="Business name (optional)">
        <Input value={business} onChange={(e) => setBusiness(e.target.value)} maxLength={150} autoComplete="off" />
      </Field>
      {problem ? <Alert tone="error">{problem.message}</Alert> : error ? <Alert tone="error">{error}</Alert> : null}
      {problem?.existingId ? (
        <Button type="button" variant="outline" disabled={busy} onClick={() => onPick(problem.existingId)}>
          Make the quote for that customer
        </Button>
      ) : null}
      {footerEl
        ? createPortal(
            <DialogActions>
              <Button type="button" variant="ghost" onClick={onBack} disabled={busy}>
                Back to search
              </Button>
              <Button type="submit" form={formId} disabled={busy}>
                {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
                Save and make quotation
              </Button>
            </DialogActions>,
            footerEl,
          )
        : null}
    </form>
  );
}
