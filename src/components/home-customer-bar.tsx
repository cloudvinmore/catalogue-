'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BookOpen, Loader2, Plus, Search, X } from 'lucide-react';
import { m } from 'motion/react';
import { GLIDE } from '@/components/motion/presets';
import { EndVisitSheet } from '@/components/end-visit-sheet';
import { HealthBadge, SegmentBadge } from '@/components/customer-badges';
import { CallerPanel } from '@/components/phone-order-sheet';
import { buttonVariants } from '@/components/ui/button';
import { SEGMENT_SHORT, type HealthStatus, type Segment } from '@/lib/customer-shared';
import { cn } from '@/lib/utils';
import { startCustomerSession } from '@/app/(internal)/customers/actions';

type Hit = {
  id: string;
  name: string;
  business: string | null;
  mobile: string;
  visit_count?: number;
  segment?: Segment;
  gst_health_status?: HealthStatus;
};

export type ActiveBarCustomer = {
  customerId: string;
  full_name: string;
  business_name: string | null;
  segment: Segment;
  gst_health_status: HealthStatus;
  hasGstin: boolean;
  visitCount: number;
};

type Mode = 'walkin' | 'phone';

/**
 * Customer bar on Home (the header strip steps aside here, so these actions appear once).
 * No customer: one quick-start bar with a Walk-in | Phone call switch. Walk-in = returning-customer search (showroom visit)
 * + "New customer visit"; Phone call = the caller panel (continue draft, start phone order, repeat, call back).
 * Active customer: summary with Open catalogue, Orders (only where the nav lacks it), Profile and End visit, plus the
 * caller panel behind "Phone call" for a call that comes in meanwhile. The top-bar phone button stays off Home.
 */
export function HomeCustomerBar({
  active,
  catalogueHref,
  ordersPlacement = null,
  canOpenCustomers,
  canOpenOrders,
  canCreateOrders,
}: {
  active: ActiveBarCustomer | null;
  catalogueHref: string;
  ordersPlacement?: 'bar' | 'side' | null | 'none';
  /** canOpen(profile, '/customers'): without it no link into the customer pages is rendered. */
  canOpenCustomers: boolean;
  canOpenOrders: boolean;
  canCreateOrders: boolean;
}) {
  const router = useRouter();
  const boxRef = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [searching, setSearching] = useState(false);
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('walkin');
  const [callOpen, setCallOpen] = useState(false);
  const [endOpen, setEndOpen] = useState(false);
  const rights = { canOpenOrders, canCreateOrders };

  const term = q.trim();

  useEffect(() => {
    if (term.length < 2) {
      setHits([]);
      setOpen(false);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch('/api/customers/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q: term }),
          signal: ctrl.signal,
        });
        if (res.ok) {
          const body = (await res.json()) as { results?: Hit[] };
          setHits(body.results ?? []);
          setOpen(true);
        }
      } catch {
        /* aborted or offline */
      } finally {
        if (!ctrl.signal.aborted) setSearching(false);
      }
    }, 220);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [term]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, { passive: true });
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  if (active) {
    return (
      <section aria-label="Active customer session" className="rounded-card border border-line bg-surface p-4">
        <div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
          <div className="min-w-0">
            <p className="micro text-muted">Active customer</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <p className="truncate text-base font-semibold text-ink">{active.business_name || active.full_name}</p>
              <SegmentBadge segment={active.segment} short />
              {active.hasGstin ? <HealthBadge status={active.gst_health_status} /> : null}
              <span className="text-xs text-muted tabular-nums">
                {active.visitCount} {active.visitCount === 1 ? 'visit' : 'visits'}
              </span>
            </div>
            {active.business_name ? <p className="mt-0.5 truncate text-xs text-muted">{active.full_name}</p> : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link href={catalogueHref} className={buttonVariants()}>
              Open catalogue
            </Link>
            <Link href={`/catalogue/lookbook?customerId=${active.customerId}`} className={buttonVariants({ variant: 'outline' })}>
              <BookOpen className="size-4" aria-hidden /> Lookbook PDF
            </Link>
            {ordersPlacement === null || ordersPlacement === 'side' ? (
              <Link href="/orders" className={buttonVariants({ variant: 'outline' })}>
                Their orders
              </Link>
            ) : null}
            {canOpenCustomers ? (
              <Link href={`/customers/${active.customerId}`} className={buttonVariants({ variant: 'outline' })}>
                Profile
              </Link>
            ) : null}
            <button
              type="button"
              aria-expanded={callOpen}
              aria-controls="home-caller"
              onClick={() => setCallOpen((v) => !v)}
              className={cn(buttonVariants({ variant: 'outline' }), callOpen && 'border-primary')}
            >
              Phone call
            </button>
            <button
              type="button"
              onClick={() => setEndOpen(true)}
              className="inline-flex h-11 items-center px-3 text-sm font-medium text-muted underline-offset-4 transition-colors hover:text-danger hover:underline"
            >
              End visit
            </button>
            <EndVisitSheet open={endOpen} onClose={() => setEndOpen(false)} customerName={active.business_name || active.full_name} />
          </div>
        </div>
        {callOpen ? (
          <div id="home-caller" className="mt-4 border-t border-line pt-4">
            <CallerPanel rights={rights} onDone={() => setCallOpen(false)} autoFocus />
          </div>
        ) : null}
      </section>
    );
  }

  return (
    <section aria-label="Start with a customer" ref={boxRef} className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-3 sm:p-4">
      <div className="flex items-center justify-between gap-3">
        <div role="radiogroup" aria-label="Who is it?" className="inline-flex rounded-full border border-line bg-paper p-0.5">
          {(
            [
              { id: 'walkin', label: 'Walk-in' },
              { id: 'phone', label: 'Phone call' },
            ] as const
          ).map((o) => (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={mode === o.id}
              onClick={() => setMode(o.id)}
              className={cn(
                'relative isolate inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold transition-colors duration-200',
                mode === o.id ? 'text-on-primary' : 'text-ink-2 hover:text-ink',
              )}
            >
              {mode === o.id ? <m.span layoutId="home-mode-pill" transition={GLIDE} className="absolute inset-0 -z-10 rounded-full bg-primary" aria-hidden /> : null}
              {o.label}
            </button>
          ))}
        </div>
        {mode === 'walkin' && canOpenCustomers ? (
          <Link href="/customers/new" className={cn(buttonVariants({ size: 'sm' }), 'hit-44 shrink-0 sm:hidden')} aria-label="New customer visit">
            <Plus className="size-4" /> New
          </Link>
        ) : null}
      </div>

      {mode === 'phone' ? (
        <CallerPanel rights={rights} autoFocus />
      ) : (
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input
            type="search"
            value={q}
            onFocus={() => hits.length > 0 && setOpen(true)}
            onChange={(e) => {
              setQ(e.target.value);
              setError(null);
            }}
            placeholder="Name, mobile or GSTIN"
            aria-label="Find a returning customer by name, mobile or GSTIN"
            autoComplete="off"
            className="h-11 w-full rounded-full border border-field bg-paper pr-10 pl-10 text-sm text-ink placeholder:text-muted focus-visible:border-primary focus-visible:outline-none [&::-webkit-search-cancel-button]:appearance-none"
          />
          {searching || pending ? (
            <Loader2 className="absolute top-1/2 right-3 size-4 -translate-y-1/2 animate-spin text-muted" aria-hidden />
          ) : q ? (
            <button
              type="button"
              aria-label="Clear customer search"
              onClick={() => {
                setQ('');
                setHits([]);
                setOpen(false);
              }}
              className="absolute top-1/2 right-1 flex size-9 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:bg-tint hover:text-ink"
            >
              <X className="size-3.5" />
            </button>
          ) : null}

          {open && term.length >= 2 ? (
            <div className="absolute inset-x-0 top-full z-30 mt-1.5 max-h-72 overflow-y-auto rounded-card border border-line bg-surface shadow-float">
              {hits.length === 0 && !searching ? (
                <p className="px-4 py-3 text-xs text-muted">
                  No customer matches “{term}”. Use <span className="font-semibold text-ink">New customer visit</span> to add them.
                </p>
              ) : (
                <ul className="divide-y divide-line">
                  {hits.map((h) => (
                    <li key={h.id}>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() =>
                          start(async () => {
                            const res = await startCustomerSession(h.id);
                            if (res.ok) router.push(res.data.redirect);
                            else setError(res.error);
                          })
                        }
                        className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-tint/60 disabled:opacity-60"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-ink">{h.business || h.name}</span>
                          <span className="block truncate text-xs text-muted tabular-nums">
                            {h.business ? `${h.name} · ` : ''}
                            {h.mobile}
                            {h.segment ? ` · ${SEGMENT_SHORT[h.segment]}` : ''}
                          </span>
                        </span>
                        <span className="shrink-0 rounded-full bg-primary px-3 py-1 text-xs font-semibold text-on-primary">
                          Start
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </div>

        {canOpenCustomers ? (
          <Link href="/customers/new" className={cn(buttonVariants(), 'hidden shrink-0 px-5 sm:inline-flex')}>
            <Plus className="size-4" /> New customer visit
          </Link>
        ) : null}
      </div>
      )}
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}
