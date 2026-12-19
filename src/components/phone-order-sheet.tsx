'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import Link from '@/components/app-link';
import { usePathname, useRouter } from 'next/navigation';
import { ChevronRight, MessageCircle, Phone, Repeat2, SearchX, UserPlus, Zap } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { showFlash } from '@/components/flash';
import { ErrorNotice } from '@/components/ui/notice';
import { SkeletonRows } from '@/components/ui/skeleton';
import { runSafeAction } from '@/lib/net-action';
import { useBusyLabel } from '@/lib/use-slow-status';
import { startCustomerSession } from '@/app/(internal)/customers/actions';
import { repeatOrderToDraft } from '@/app/(internal)/orders/actions';
import { SegmentBadge } from '@/components/customer-badges';
import { OrderStatusBadge } from '@/components/order-status-badge';
import { VisitLockNotice, VisitLockPill } from '@/components/visit-lock';
import { Sheet } from '@/components/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { PREFILL_MOBILE_KEY, whatsappHref, type CallerSummary, type CustomerMatch, type Segment, type SessionBrand, type VisitLock } from '@/lib/customer-shared';
import { GSTIN_RE } from '@/lib/gst/types';
import { fetchJson } from '@/lib/net';
import { cn } from '@/lib/utils';

/** `lastVisitedAt` is '' for a colleague's customer found by their exact number: only who they are is known, plus their usual catalogue. */
type Row = { id: string; name: string; business: string | null; mobile: string; segment: Segment; lastVisitedAt: string; brand?: SessionBrand; caller: CallerSummary | null; lock: VisitLock | null };
type SearchRow = { id: string; name: string; business: string | null; mobile: string; segment: Segment; last_visited_at: string; caller: CallerSummary | null; lock: VisitLock | null };

const SESSION_CHANNELS = [
  { id: 'SHOWROOM', label: 'Showroom' },
  { id: 'PHONE', label: 'Phone' },
  { id: 'EXPO', label: 'Expo' },
] as const;
type SessionChannel = (typeof SESSION_CHANNELS)[number]['id'];

const fmtDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** What was typed: a mobile (+91, spaces and a leading 0 dropped), a GSTIN, or a name. */
export function readCustomerQuery(query: string): { kind: 'mobile' | 'gstin' | 'name' | 'none'; value: string } {
  const text = query.trim();
  const compact = text.replace(/[\s-]/g, '');
  const digits = compact.replace(/^\+91/, '').replace(/^0/, '');
  if (/^\d{10}$/.test(digits)) return { kind: 'mobile', value: digits };
  if (GSTIN_RE.test(compact.toUpperCase())) return { kind: 'gstin', value: compact.toUpperCase() };
  return text.length >= 2 ? { kind: 'name', value: text.slice(0, 60) } : { kind: 'none', value: '' };
}

export type CallerRights = {
  /** canOpen(profile, '/orders'): Continue draft and View appear only with it. */
  canOpenOrders: boolean;
  /** create_orders: Repeat appears only with it. */
  canCreateOrders: boolean;
};

/**
 * "Who's calling?": find the caller by mobile, GSTIN or name, then act from one card: continue their open draft, start a
 * phone order, view or repeat a recent document, call or WhatsApp them back. Everything typed travels in POST bodies,
 * never in a URL; the lookup routes are manage_customers only and send no money (status and item counts only).
 * Used inside the top-bar sheet, and as Home's one customer search (`anyChannel`: the card asks how they reached us and
 * starts the session on that channel).
 */
export function CallerPanel({
  rights,
  onDone,
  autoFocus = false,
  anyChannel = false,
}: {
  rights: CallerRights;
  onDone?: () => void;
  autoFocus?: boolean;
  anyChannel?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [searched, setSearched] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [retry, setRetry] = useState(0);
  const [doing, setDoing] = useState<'visit' | 'draft' | 'repeat'>('visit');
  const [channel, setChannel] = useState<SessionChannel>('SHOWROOM');
  const openingLabel = useBusyLabel(
    pending,
    doing === 'repeat' ? 'Copying the order into a draft…' : doing === 'draft' ? 'Opening their draft…' : anyChannel ? 'Starting the session…' : 'Starting the phone order…',
    '',
  );
  const label = anyChannel ? 'Customer name, mobile or GSTIN' : "Caller's mobile, GSTIN or name";
  const sequence = useRef(0);
  const typed = readCustomerQuery(query);
  const key = `${typed.kind}|${typed.value}`;

  useEffect(() => {
    const [kind, value] = key.split('|');
    const mine = ++sequence.current;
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
        const body = (await res.json()) as { match?: CustomerMatch | null; caller?: CallerSummary | null; results?: SearchRow[] };
        if (mine !== sequence.current) return;
        const m = body.match;
        const next: Row[] = m
          ? [{ id: m.id, name: m.full_name, business: m.business_name, mobile: m.mobile_number, segment: m.segment, lastVisitedAt: m.last_visited_at, brand: m.own ? undefined : (m.default_brand_view as SessionBrand), caller: body.caller ?? null, lock: m.lock }]
          : (body.results ?? []).slice(0, 6).map((r) => ({ id: r.id, name: r.name, business: r.business, mobile: r.mobile, segment: r.segment, lastVisitedAt: r.last_visited_at, caller: r.caller, lock: r.lock }));
        setRows(next);
        setPicked(next.length === 1 ? next[0].id : null);
        setSearched(key);
        setError(null);
      } catch {
        if (mine === sequence.current) setError(navigator.onLine ? 'The server did not answer the search.' : 'The connection dropped while searching.');
      } finally {
        if (mine === sequence.current) setLooking(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [key, retry]);

  function go(href: string) {
    setQuery('');
    onDone?.();
    router.push(href);
  }

  function visit(id: string, draftId?: string, brand?: SessionBrand) {
    setDoing(draftId ? 'draft' : 'visit');
    const here = /^\/(products|p)\//.test(pathname) ? pathname : '/catalogue';
    setError(null);
    start(async () => {
      const res = await runSafeAction(() => startCustomerSession(id, brand, { channel: anyChannel ? channel : 'PHONE', next: draftId ? `/orders/${draftId}` : here }));
      if (!res.ok) return setError(res.error);
      go(res.data.redirect);
    });
  }

  function repeat(orderId: string) {
    setDoing('repeat');
    setError(null);
    start(async () => {
      const res = await runSafeAction(() => repeatOrderToDraft(orderId));
      if (!res.ok) return setError(res.error);
      const { added, skipped, already } = res.data;
      showFlash(
        [
          `Copied ${added} item${added === 1 ? '' : 's'} at today's prices.`,
          already ? `${already} already on the draft kept ${already === 1 ? 'its' : 'their'} quantity and discount.` : '',
          skipped ? `${skipped} could not be ordered today.` : '',
        ]
          .filter(Boolean)
          .join(' '),
      );
      go(res.data.redirect);
    });
  }

  /** Quick capture (default) or the full form, carrying a typed mobile through sessionStorage (never the URL). */
  function newCaller(full = false) {
    if (typed.kind === 'mobile') sessionStorage.setItem(PREFILL_MOBILE_KEY, typed.value);
    else sessionStorage.removeItem(PREFILL_MOBILE_KEY);
    const query = [full ? '' : 'quick=1', anyChannel ? '' : 'channel=PHONE'].filter(Boolean).join('&');
    const target = query ? `/customers/new?${query}` : '/customers/new';
    setQuery('');
    onDone?.();
    if (pathname === '/customers/new') window.location.assign(target); // a fresh form reads the number
    else router.push(target);
  }

  const noMatch = searched === key && !looking && rows.length === 0;

  return (
    <div className="flex flex-col gap-3">
      <Input
        type="search"
        name="caller"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        inputMode="search"
        autoFocus={autoFocus}
        aria-label={label}
        placeholder={label}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="h-12 text-base [&::-webkit-search-cancel-button]:appearance-none"
      />

      <div aria-live="polite" aria-busy={looking || pending} className="flex flex-col gap-2">
        {pending ? (
          <p role="status" className="text-sm font-medium text-ink-2">
            {openingLabel}
          </p>
        ) : looking && !rows.length ? (
          <SkeletonRows count={3} thumb={false} label="Looking for the customer" className="rounded-card border border-line bg-surface" />
        ) : null}
        {error ? (
          searched === key || looking ? (
            <ErrorNotice title={error} onRetry={() => setRetry((n) => n + 1)}>
              Check the Wi-Fi, then tap Retry. Nothing was saved or changed.
            </ErrorNotice>
          ) : (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )
        ) : null}

        {rows.length ? (
          <ul className="flex flex-col gap-2">
            {rows.map((r) =>
              picked === r.id ? (
                <li key={r.id}>
                  <CallerCard row={r} rights={rights} pending={pending} {...(anyChannel ? { channel, onChannel: setChannel } : {})} onStart={() => visit(r.id, undefined, r.brand)} onContinue={(draftId) => visit(r.id, draftId)} onLeave={() => { setQuery(''); onDone?.(); }} onRepeat={repeat} />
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

        {noMatch ? (
          <EmptyState
            compact
            icon={<SearchX />}
            className="rounded-card border border-dashed border-line-strong"
            title={`No customer found for “${query.trim()}”.`}
            actions={
              <>
                <Button onClick={() => newCaller()}>
                  <Zap aria-hidden /> Quick capture (30 sec)
                </Button>
                <Button variant="outline" onClick={() => newCaller(true)}>
                  <UserPlus aria-hidden /> Add customer
                </Button>
              </>
            }
          >
            {typed.kind === 'mobile' ? 'Nobody is saved with this number. Their mobile carries over to the new form.' : typed.kind === 'gstin' ? 'No customer has this GSTIN.' : 'Try their 10-digit mobile: +91, spaces and dashes are fine.'}
          </EmptyState>
        ) : null}
      </div>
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
  row: Row;
  rights: CallerRights;
  pending: boolean;
  /** Home only: how this customer reached us. */
  channel?: SessionChannel;
  onChannel?: (channel: SessionChannel) => void;
  onStart: () => void;
  onContinue: (draftId: string) => void;
  /** A plain link was followed (View): close the sheet. */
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
          <p className="mt-0.5 truncate text-xs text-muted tabular-nums">
            {row.business ? `${row.name} · ` : ''}
            {row.mobile} · {row.lastVisitedAt ? `last visit ${fmtDate.format(new Date(row.lastVisitedAt))}` : 'returning customer'}
          </p>
        </div>
        <div className="flex shrink-0 gap-1.5">
          <a href={`tel:+91${row.mobile}`} aria-label={`Call ${row.name}`} className={iconBtn}>
            <Phone className="size-4" strokeWidth={1.8} aria-hidden />
          </a>
          <a href={whatsappHref(row.mobile)} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp ${row.name}`} className={iconBtn}>
            <MessageCircle className="size-4" strokeWidth={1.8} aria-hidden />
          </a>
        </div>
      </div>

      {channel && onChannel && !row.lock ? (
        <div role="radiogroup" aria-label="How did they reach us?" className="flex gap-1.5">
          {SESSION_CHANNELS.map((c) => (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={channel === c.id}
              onClick={() => onChannel(c.id)}
              className={cn(
                'press-sm h-11 flex-1 rounded-full border px-3 text-[13px] font-semibold transition-colors sm:flex-none sm:px-5',
                channel === c.id ? 'border-primary bg-primary text-on-primary' : 'border-line bg-paper text-ink-2 hover:text-ink',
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
            <Button disabled={pending} onClick={() => onContinue(draft.id)} className="flex-1">
              Continue draft
              <span className="tabular-nums opacity-80">
                ({draft.itemCount} {draft.itemCount === 1 ? 'item' : 'items'})
              </span>
            </Button>
          ) : null}
          <Button variant={draft ? 'outline' : 'default'} disabled={pending} onClick={onStart} className="flex-1">
            {channel ? 'Start session' : 'Start phone order'}
          </Button>
        </div>
      )}

      {recent.length ? (
        <div className="flex flex-col">
          <p className="micro pb-1 text-muted">Recent orders</p>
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
                      aria-label={`Repeat ${o.doc_number ?? 'this order'} ${draft ? 'into the open draft' : 'into a new draft'}`}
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

/** Top-bar "Who's calling?" button and sheet. Not on Home: the Home bar's customer search is the same panel. */
export function PhoneOrderSheet(rights: CallerRights) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  if (pathname === '/') return null;
  return (
    <>
      <button type="button" data-phone-order aria-label="Who's calling?" aria-haspopup="dialog" onClick={() => setOpen(true)} className="press flex size-11 items-center justify-center rounded-full text-ink hover:bg-tint">
        <Phone className="size-[18px]" strokeWidth={1.7} aria-hidden />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Who's calling?">
        {open ? <CallerPanel rights={rights} onDone={() => setOpen(false)} autoFocus /> : null}
      </Sheet>
    </>
  );
}
