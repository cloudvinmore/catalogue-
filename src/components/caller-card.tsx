'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import Link from '@/components/app-link';
import { usePathname, useRouter } from 'next/navigation';
import { ChevronRight, MessageCircle, Phone, Repeat2, UserPlus } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { ErrorNotice } from '@/components/ui/notice';
import { SkeletonRows } from '@/components/ui/skeleton';
import { OFFLINE_ERROR, runSafeAction } from '@/lib/net-action';
import { useBusyLabel } from '@/lib/use-slow-status';
import { startCustomerSession } from '@/app/(internal)/customers/actions';
import { repeatOrderToDraft } from '@/app/(internal)/orders/actions';
import { SegmentBadge } from '@/components/customer-badges';
import { OrderStatusBadge } from '@/components/order-status-badge';
import { VisitLockNotice, VisitLockPill } from '@/components/visit-lock';
import { Button } from '@/components/ui/button';
import { PREFILL_MOBILE_KEY, readCustomerQuery, whatsappHref, type CallerSummary, type CustomerMatch, type CustomerSearchRow, type Segment, type SessionBrand, type VisitLock } from '@/lib/customer-shared';
import { fetchJson } from '@/lib/net';
import { cn } from '@/lib/utils';

/*
 * The Customers half of the unified search: find someone by mobile, GSTIN or name, then act from one card (start a session,
 * continue their open draft, view or repeat a recent order, call or WhatsApp). Everything typed travels in POST bodies, never
 * in a URL; the lookup routes are manage_customers only and send no money (status and item counts only).
 */

export type CallerRights = {
  /** canOpen(profile, '/orders'): Continue draft and View appear only with it. */
  canOpenOrders: boolean;
  /** create_orders: Repeat appears only with it. */
  canCreateOrders: boolean;
};

/** `lastVisitedAt` is '' for a colleague's customer found by their exact number: only who they are is known, plus their usual catalogue. */
/** One customer as the lookup returns them. */
export type CustomerHit = { id: string; name: string; business: string | null; mobile: string; segment: Segment; lastVisitedAt: string; brand?: SessionBrand; caller: CallerSummary | null; lock: VisitLock | null };

export const toCustomerRow = (r: CustomerSearchRow): CustomerHit => ({ id: r.id, name: r.name, business: r.business, mobile: r.mobile, segment: r.segment, lastVisitedAt: r.last_visited_at, brand: r.brand, caller: r.caller, lock: r.lock });

const SESSION_CHANNELS = [
  { id: 'SHOWROOM', label: 'Showroom' },
  { id: 'PHONE', label: 'Phone' },
  { id: 'EXPO', label: 'Expo' },
] as const;
type SessionChannel = (typeof SESSION_CHANNELS)[number]['id'];

const fmtDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

export type CustomerSearch = ReturnType<typeof useCustomerSearch>;

/** The lookup behind the Customers group. `enabled` false (no manage_customers, Present mode) asks nothing. */
export function useCustomerSearch(query: string, enabled: boolean) {
  const [rows, setRows] = useState<CustomerHit[]>([]);
  const [looking, setLooking] = useState(false);
  const [searched, setSearched] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const sequence = useRef(0);
  const typed = readCustomerQuery(query);
  const key = enabled ? `${typed.kind}|${typed.value}` : 'none|';

  useEffect(() => {
    const [kind, value] = key.split('|');
    const mine = ++sequence.current;
    setError(null);
    if (kind === 'none') {
      setRows([]);
      setSearched('');
      setLooking(false);
      return;
    }
    setLooking(true);
    const t = setTimeout(async () => {
      try {
        const lookup = kind !== 'name';
        const res = await fetchJson(lookup ? '/api/customers/lookup' : '/api/customers/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-idempotent': '1' },
          body: JSON.stringify(lookup ? { [kind]: value } : { q: value }),
        });
        if (!res.ok) throw new Error();
        const body = (await res.json()) as { match?: CustomerMatch | null; caller?: CallerSummary | null; results?: CustomerSearchRow[] };
        if (mine !== sequence.current) return;
        const m = body.match;
        setRows(
          m
            ? [{ id: m.id, name: m.full_name, business: m.business_name, mobile: m.mobile_number, segment: m.segment, lastVisitedAt: m.last_visited_at, brand: m.default_brand_view as SessionBrand, caller: body.caller ?? null, lock: m.lock }]
            : (body.results ?? []).slice(0, 6).map(toCustomerRow),
        );
        setSearched(key);
      } catch {
        if (mine === sequence.current) setError(navigator.onLine ? 'Customer search is unavailable.' : OFFLINE_ERROR);
      } finally {
        if (mine === sequence.current) setLooking(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [key, retry]);

  // Rows from an earlier term stay up while the next answer is on its way.
  return { typed, rows: key === 'none|' ? [] : rows, looking, searched: searched === key, error, retry: () => setRetry((n) => n + 1) };
}

export function CustomerResults({ search, query, rights, onDone, productsFound = false }: { search: CustomerSearch; query: string; rights: CallerRights; onDone: () => void; /** The same words found furniture: it was not a person's name, so no new customer is offered. */ productsFound?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const { typed, rows, looking, searched, error, retry } = search;
  // "Chair" found furniture, "135" is half a code: neither is someone to add.
  const notAPerson = typed.kind === 'name' && (productsFound || /\d/.test(typed.value));
  const [picked, setPicked] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [doing, setDoing] = useState<'visit' | 'draft' | 'repeat'>('visit');
  const [channel, setChannel] = useState<SessionChannel>('SHOWROOM');
  const openingLabel = useBusyLabel(pending, doing === 'repeat' ? 'Copying the quotation into a draft…' : doing === 'draft' ? 'Opening their draft…' : 'Opening the catalogue…', '');
  const open = rows.length === 1 ? rows[0].id : picked;

  function go(href: string) {
    onDone();
    router.push(href);
  }

  function visit(id: string, draftId?: string, brand?: SessionBrand) {
    setDoing(draftId ? 'draft' : 'visit');
    const here = /^\/(products|p)\//.test(pathname) ? pathname : '/catalogue';
    setFailure(null);
    start(async () => {
      const res = await runSafeAction(() => startCustomerSession(id, brand, { channel, next: draftId ? `/orders/${draftId}` : here }));
      if (!res.ok) return setFailure(res.error);
      const who = rows.find((r) => r.id === id);
      showFlash(`Now attending ${who?.business || who?.name || 'the customer'}`);
      go(res.data.redirect);
    });
  }

  function repeat(orderId: string) {
    setDoing('repeat');
    setFailure(null);
    start(async () => {
      const res = await runSafeAction(() => repeatOrderToDraft(orderId));
      if (!res.ok) return setFailure(res.error);
      const { added, skipped, already } = res.data;
      showFlash(
        [
          `Copied ${added} item${added === 1 ? '' : 's'} at today's prices.`,
          already ? `${already} already on the draft kept ${already === 1 ? 'its' : 'their'} quantity and discount.` : '',
          skipped ? `${skipped} unavailable.` : '',
        ]
          .filter(Boolean)
          .join(' '),
      );
      go(res.data.redirect);
    });
  }

  /** The customer form, carrying a typed mobile through sessionStorage (never the URL). */
  function newCustomer() {
    if (typed.kind === 'mobile') sessionStorage.setItem(PREFILL_MOBILE_KEY, typed.value);
    else sessionStorage.removeItem(PREFILL_MOBILE_KEY);
    const target = '/customers/new';
    onDone();
    if (pathname === '/customers/new') window.location.assign(target); // a fresh form reads the number
    else router.push(target);
  }

  return (
    <div aria-busy={looking || pending} className="flex flex-col gap-2">
      {pending ? (
        <p role="status" className="text-sm font-medium text-ink-2">
          {openingLabel}
        </p>
      ) : looking && !rows.length ? (
        <SkeletonRows count={2} thumb={false} label="Looking for the customer" className="rounded-card border border-line bg-surface" />
      ) : null}
      {error ? (
        <ErrorNotice title={error} onRetry={retry}>
          Check your connection, then select Retry.
        </ErrorNotice>
      ) : null}
      {failure ? (
        <p role="alert" className="text-sm text-danger">
          {failure}
        </p>
      ) : null}

      {rows.length ? (
        <ul className="flex flex-col gap-2">
          {rows.map((r) =>
            open === r.id ? (
              <li key={r.id}>
                <CallerCard row={r} rights={rights} pending={pending} channel={channel} onChannel={setChannel} onStart={() => visit(r.id, undefined, r.brand)} onContinue={(draftId) => visit(r.id, draftId)} onLeave={onDone} onRepeat={repeat} />
              </li>
            ) : (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => setPicked(r.id)}
                  className="press flex min-h-14 w-full items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-2.5 text-left transition-colors hover:bg-tint"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-ink">{r.business || r.name}</span>
                    <span className="block truncate text-xs text-muted">
                      {r.business ? `${r.name} · ` : ''}
                      {r.lastVisitedAt ? `last visit ${fmtDate.format(new Date(r.lastVisitedAt))}` : 'Returning customer'}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {r.lock ? <VisitLockPill lock={r.lock} className="max-w-[11rem]" /> : null}
                    <SegmentBadge segment={r.segment} short />
                    <ChevronRight className="size-4 text-muted" aria-hidden />
                  </span>
                </button>
              </li>
            ),
          )}
        </ul>
      ) : null}

      {searched && !looking && !error && !rows.length && notAPerson ? <p className="px-1 text-sm text-muted">No customer matches.</p> : null}
      {searched && !looking && !error && !rows.length && !notAPerson ? (
        <div className="flex flex-col gap-3 rounded-card border border-dashed border-line-strong p-4">
          <p className="text-sm break-words text-ink-2">
            {typed.kind === 'mobile'
              ? 'No customer found with this number. It will be carried to the new form.'
              : typed.kind === 'gstin'
                ? 'No customer has this GSTIN.'
                : `No customer found for “${query.trim()}”.`}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant={typed.kind === 'name' ? 'outline' : 'default'} onClick={() => newCustomer()}>
              <UserPlus aria-hidden /> Add customer
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** The matched caller: who they are, a way to call back, and the next step in one tap. */
function CallerCard({
  row,
  rights,
  pending,
  channel,
  onChannel,
  onStart,
  onContinue,
  onLeave,
  onRepeat,
}: {
  row: CustomerHit;
  rights: CallerRights;
  pending: boolean;
  /** How this customer reached us. */
  channel: SessionChannel;
  onChannel: (channel: SessionChannel) => void;
  onStart: () => void;
  onContinue: (draftId: string) => void;
  /** A plain link was followed (View): close the search. */
  onLeave: () => void;
  onRepeat: (orderId: string) => void;
}) {
  const draft = rights.canOpenOrders ? row.caller?.openDraft ?? null : null;
  const recent = rights.canOpenOrders ? row.caller?.recent ?? [] : [];
  const iconBtn = 'press flex size-11 items-center justify-center rounded-full border border-line bg-paper text-ink transition-colors hover:bg-tint';
  return (
    <article aria-label={`Customer ${row.business || row.name}`} className="flex flex-col gap-4 rounded-panel border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-base font-semibold text-ink">{row.business || row.name}</p>
            <SegmentBadge segment={row.segment} short />
          </div>
          <p className="mt-0.5 truncate text-[13px] text-muted tabular-nums">
            {row.business ? `${row.name} · ` : ''}
            {row.mobile} · {row.lastVisitedAt ? `last visit ${fmtDate.format(new Date(row.lastVisitedAt))}` : 'returning customer'}
          </p>
        </div>
        <div className="flex shrink-0 gap-1.5">
          <a href={`tel:+91${row.mobile}`} aria-label={`Call ${row.name}`} className={iconBtn}>
            <Phone className="size-4" aria-hidden />
          </a>
          <a href={whatsappHref(row.mobile)} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp ${row.name}`} className={iconBtn}>
            <MessageCircle className="size-4" aria-hidden />
          </a>
        </div>
      </div>

      {!row.lock ? (
        <div role="radiogroup" aria-label="Enquiry channel" className="flex gap-1.5">
          {SESSION_CHANNELS.map((c) => (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={channel === c.id}
              onClick={() => onChannel(c.id)}
              className={cn(
                'press-sm h-11 flex-1 rounded-full border px-3 text-[13px] font-semibold transition-colors sm:flex-none sm:px-5',
                channel === c.id ? 'border-primary/45 bg-primary/[0.1] font-semibold text-ink' : 'border-line bg-paper text-ink-2 hover:text-ink',
              )}
            >
              {c.label}
            </button>
          ))}
        </div>
      ) : null}

      {row.lock ? (
        <VisitLockNotice lock={row.lock} />
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row">
          {draft ? (
            <Button disabled={pending} onClick={() => onContinue(draft.id)} className="sm:flex-1">
              Continue draft
              <span className="tabular-nums opacity-80">
                ({draft.itemCount} {draft.itemCount === 1 ? 'item' : 'items'})
              </span>
            </Button>
          ) : null}
          <Button variant={draft ? 'outline' : 'default'} disabled={pending} onClick={onStart} className="sm:flex-1">
            Attend
          </Button>
        </div>
      )}

      {recent.length ? (
        <div className="flex flex-col">
          <p className="micro pb-1 text-muted">Recent quotations</p>
          <ul className="divide-y divide-line border-t border-line">
            {recent.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-ink tabular-nums">{o.doc_number ?? 'Draft'}</span>
                    <OrderStatusBadge status={o.status} />
                  </div>
                  <p className="mt-0.5 text-xs text-muted tabular-nums">
                    {o.item_count} {o.item_count === 1 ? 'item' : 'items'} · {fmtDate.format(new Date(o.created_at))}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Link href={`/orders/${o.id}`} onClick={onLeave} className="hit-44 rounded-full px-3 py-1.5 text-sm font-medium text-ink hover:bg-tint">
                    View
                  </Link>
                  {rights.canCreateOrders && !row.lock ? (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => onRepeat(o.id)}
                      aria-label={`Repeat ${o.doc_number ?? 'this quotation'} ${draft ? 'into the open draft' : 'into a new draft'}`}
                      className={cn('hit-44 inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-sm font-medium text-ink hover:bg-tint disabled:opacity-50')}
                    >
                      <Repeat2 className="size-3.5" aria-hidden /> Repeat
                    </button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </article>
  );
}
