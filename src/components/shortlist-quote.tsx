'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { ChevronRight, Loader2, UserPlus } from 'lucide-react';
import { createCustomerAndStartVisit, recentCustomers } from '@/app/(internal)/customers/actions';
import { startQuoteFromShortlist } from '@/app/(internal)/orders/actions';
import { SegmentBadge } from '@/components/customer-badges';
import { showFlash } from '@/components/flash';
import { DialogActions, useFooterSlot } from '@/components/floating-dialog';
import { Sheet } from '@/components/sheet';
import { VisitLockPill } from '@/components/visit-lock';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { runSafeAction } from '@/lib/net-action';
import type { ShortlistItem } from '@/lib/catalogue-shared';
import { SEGMENT_LABEL, SEGMENTS, SESSION_BRANDS, formatMobile, isB2B, type CustomerMatch, type Segment, type SessionBrand, type VisitLock, readCustomerQuery } from '@/lib/customer-shared';
import { fetchJson } from '@/lib/net';
import { cn } from '@/lib/utils';

type Found = { id: string; name: string; business: string | null; mobile: string; segment: Segment; lock: VisitLock | null; brand?: string };

/** Who the quotation is for. `id` is null for someone just added: their visit is already open. */
type Chosen = { id: string | null; name: string; /** Null when only their record knows it (a number already saved). */ segment: Segment | null; brand?: string };

/** The two steps of a quotation without a customer in session. */
function Steps({ step }: { step: 1 | 2 }) {
  return (
    <ol className="grid grid-cols-2 gap-2">
      {(['Customer', 'Review'] as const).map((label, i) => {
        const reached = i < step;
        return (
          <li key={label} aria-current={step === i + 1 ? 'step' : undefined} className={cn('border-t-2 pt-2 text-[13px] font-semibold transition-colors', reached ? 'border-primary text-ink' : 'border-line-strong text-muted')}>
            {label}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * "Create quotation": with a customer in session, one tap; otherwise Customer (pick or add) and then Review. Only product and
 * colour ids and quantities go to the server: it picks the price from the customer's own record.
 */
export function MakeQuotation({ items, customerName, compact = false }: { items: ShortlistItem[]; customerName: string | null; compact?: boolean }) {
  const router = useRouter();
  const [picking, setPicking] = useState(false);
  // "Add customer" is a step of the same sheet: its buttons sit in the sheet's pinned footer.
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const footer = useFooterSlot();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function close() {
    setPicking(false);
    setAdding(false);
    setChosen(null);
    setError(null);
  }

  function quote(customerId?: string, brand?: string) {
    setError(null);
    start(async () => {
      const res = await runSafeAction(() => startQuoteFromShortlist({ customerId, brand: SESSION_BRANDS.find((b) => b === brand) as SessionBrand | undefined, items: items.map((i) => ({ productId: i.id, variantId: i.variantId, qty: i.qty })) }));
      if (!res.ok) {
        setError(res.error);
        if (compact && !picking) showFlash(res.error);
        return;
      }
      const { added, already, skipped, redirect } = res.data;
      showFlash(
        [
          added ? `${added} added to the quotation.` : '',
          already ? `${already} already included.` : '',
          skipped ? `${skipped} unavailable.` : '',
        ]
          .filter(Boolean)
          .join(' '),
      );
      close();
      router.push(redirect);
    });
  }

  const label = pending ? 'Creating quotation…' : 'Create quotation';

  return (
    <>
      <button
        type="button"
        onClick={() => (customerName && !picking ? quote() : setPicking(true))}
        disabled={pending}
        aria-haspopup={customerName ? undefined : 'dialog'}
        className={cn(
          'press inline-flex min-w-0 items-center justify-center gap-1.5 rounded-full bg-primary font-semibold whitespace-nowrap text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-60',
          compact ? 'h-11 px-3 text-[13px]' : 'h-12 w-full px-5 text-[15px]',
        )}
      >
        {pending ? <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden /> : null}
        <span className="truncate">{label}</span>
      </button>
      {!compact && error && !picking ? <Alert tone="error">{error}</Alert> : null}
      <Sheet
        open={picking}
        onClose={close}
        busy={pending}
        focusField={!chosen}
        title={chosen ? 'Review' : adding ? 'Add customer' : 'Select customer'}
        footer={
          chosen ? (
            <DialogActions>
              {chosen.id ? (
                <Button type="button" variant="ghost" onClick={() => setChosen(null)} disabled={pending}>
                  Change customer
                </Button>
              ) : null}
              <Button type="button" onClick={() => quote(chosen.id ?? undefined, chosen.brand)} disabled={pending}>
                {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
                {pending ? 'Creating quotation…' : 'Create quotation'}
              </Button>
            </DialogActions>
          ) : adding ? (
            footer.slot
          ) : undefined
        }
      >
        <Steps step={chosen ? 2 : 1} />
        {chosen ? (
          <Review chosen={chosen} items={items} error={error} />
        ) : (
          <CustomerPick pending={pending} onPick={setChosen} adding={adding} setAdding={setAdding} footerEl={footer.el} />
        )}
      </Sheet>
    </>
  );
}

/** Step two: who it is for, how it will be priced and what goes on it. Nothing is created before Create quotation. */
function Review({ chosen, items, error }: { chosen: Chosen; items: ShortlistItem[]; error: string | null }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 text-base font-semibold break-words text-ink">{chosen.name}</p>
          {chosen.segment ? <SegmentBadge segment={chosen.segment} short /> : null}
        </div>
        {chosen.segment ? <p className="text-sm text-muted">{isB2B(chosen.segment) ? 'Dealer pricing will apply.' : 'MRP will apply, GST included.'}</p> : null}
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <ul className="divide-y divide-line border-y border-line">
        {items.map((i) => (
          <li key={i.id} className="flex items-center gap-3 py-2.5">
            <span className="size-12 shrink-0 overflow-hidden rounded-field bg-tint">{i.heroUrl ? <img src={i.heroUrl} alt="" loading="lazy" decoding="async" className="size-full object-cover object-[50%_82%]" /> : null}</span>
            <span className="min-w-0 flex-1 text-[15px] leading-snug font-medium text-ink">{i.name}</span>
            {i.qty ? (
              <span className="shrink-0 text-sm text-ink-2 tabular-nums">
                {i.qty} {i.qty === 1 ? 'piece' : 'pieces'}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="text-[13px] text-muted">Quantities and discounts can be changed in the draft.</p>
    </div>
  );
}

/** Search an existing customer (POST bodies only) or add one; either way ends in `onPick`. */
function CustomerPick({ pending, onPick, adding, setAdding, footerEl }: { pending: boolean; onPick: (chosen: Chosen) => void; adding: boolean; setAdding: (adding: boolean) => void; footerEl: HTMLElement | null }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Found[]>([]);
  // Before anything is typed: the customers seen last, as in Attend customer. Search still works when they cannot be read.
  const [recent, setRecent] = useState<Found[]>([]);
  const [searched, setSearched] = useState('');
  const [searchError, setSearchError] = useState(false);
  const sequence = useRef(0);
  const typed = readCustomerQuery(query);
  const key = `${typed.kind}|${typed.value}`;

  useEffect(() => {
    let live = true;
    void runSafeAction(recentCustomers).then((res) => {
      if (live && res.ok) setRecent(res.data);
    });
    return () => {
      live = false;
    };
  }, []);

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

  if (adding) return <QuickAdd mobile={typed.kind === 'mobile' ? typed.value : ''} pending={pending} onPick={onPick} onBack={() => setAdding(false)} footerEl={footerEl} />;

  const shown = typed.kind === 'none' ? recent : results;

  return (
    <div className="flex flex-col gap-3">
      <Input type="search" autoComplete="off" spellCheck={false} enterKeyHint="search" aria-label="Search by name, mobile or GSTIN" placeholder="Search by name, mobile or GSTIN" value={query} onChange={(e) => setQuery(e.target.value)} className="h-12 text-base" />
      {searchError ? <Alert tone="error">Search is unavailable. Check your connection.</Alert> : null}
      <div aria-live="polite">
        {shown === recent && recent.length ? <p className="mb-2 text-[13px] font-medium text-ink-2">Recent customers</p> : null}
        {shown.length ? (
          <ul className="flex flex-col gap-2">
            {shown.map((r) => (
              <li key={r.id}>
                <button type="button" disabled={pending || Boolean(r.lock)} onClick={() => onPick({ id: r.id, name: r.business || r.name, segment: r.segment, brand: r.brand })} className="press flex min-h-14 w-full items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-2.5 text-left transition-colors hover:bg-tint disabled:opacity-60">
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-semibold text-ink">{r.business || r.name}</span>
                    <span className="block truncate text-[13px] text-muted tabular-nums">
                      {r.business ? `${r.name} · ` : ''}
                      {formatMobile(r.mobile)}
                    </span>
                    {r.lock ? <VisitLockPill lock={r.lock} className="mt-1 max-w-full" /> : null}
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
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
function QuickAdd({ mobile, pending, onPick, onBack, footerEl }: { mobile: string; pending: boolean; onPick: (chosen: Chosen) => void; onBack: () => void; footerEl: HTMLElement | null }) {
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
      onPick({ id: null, name: business.trim() || name.trim(), segment }); // the visit just started is the one the server will use
    });
  }

  return (
    <form id={formId} onSubmit={save} className="flex flex-col gap-3">
      <Field label="Name">
        <Input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} autoComplete="off" autoFocus className="h-12 text-base" />
      </Field>
      <Field label="Mobile">
        <Input type="tel" inputMode="tel" value={number} onChange={(e) => setNumber(e.target.value)} required maxLength={16} autoComplete="off" className="h-12 text-base tabular-nums" />
      </Field>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-[13px] font-semibold text-ink-2">Customer type</legend>
        <div className="grid grid-cols-2 gap-1.5">
          {SEGMENTS.map((s) => (
            <label
              key={s}
              className={cn(
                'press-sm flex min-h-11 cursor-pointer items-center justify-center rounded-field border px-2 text-center text-sm font-semibold has-focus-visible:outline-2 has-focus-visible:outline-primary',
                segment === s ? 'border-primary bg-primary/[0.07] text-ink ring-1 ring-primary ring-inset' : 'border-line bg-paper text-ink-2',
              )}
            >
              <input type="radio" name="quote-segment" value={s} checked={segment === s} onChange={() => setSegment(s)} className="sr-only" />
              {SEGMENT_LABEL[s]}
            </label>
          ))}
        </div>
      </fieldset>
      <Field label="Business name (optional)">
        <Input value={business} onChange={(e) => setBusiness(e.target.value)} maxLength={150} autoComplete="off" className="h-12 text-base" />
      </Field>
      {problem ? <Alert tone="error">{problem.message}</Alert> : null}
      {problem?.existingId ? (
        <Button type="button" variant="outline" disabled={busy} onClick={() => onPick({ id: problem.existingId!, name: business.trim() || name.trim(), segment: null })}>
          Use this customer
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
                Save & continue
              </Button>
            </DialogActions>,
            footerEl,
          )
        : null}
    </form>
  );
}
