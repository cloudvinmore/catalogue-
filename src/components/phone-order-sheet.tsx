'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Loader2, Phone } from 'lucide-react';
import { startCustomerSession } from '@/app/(internal)/customers/actions';
import { SegmentBadge } from '@/components/customer-badges';
import { Sheet } from '@/components/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { PREFILL_MOBILE_KEY, type CustomerMatch, type Segment } from '@/lib/customer-shared';
import { GSTIN_RE } from '@/lib/gst/types';

type Row = { id: string; name: string; business: string | null; segment: Segment; lastVisitedAt: string; openDraftId: string | null };
type SearchRow = { id: string; name: string; business: string | null; segment: Segment; last_visited_at: string; openDraftId: string | null };

const fmtDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** What was typed: a mobile (+91, spaces and a leading 0 dropped), a GSTIN, or a name. */
function read(query: string): { kind: 'mobile' | 'gstin' | 'name' | 'none'; value: string } {
  const text = query.trim();
  const compact = text.replace(/[\s-]/g, '');
  const digits = compact.replace(/^\+91/, '').replace(/^0/, '');
  if (/^\d{10}$/.test(digits)) return { kind: 'mobile', value: digits };
  if (GSTIN_RE.test(compact.toUpperCase())) return { kind: 'gstin', value: compact.toUpperCase() };
  return text.length >= 2 ? { kind: 'name', value: text.slice(0, 60) } : { kind: 'none', value: '' };
}

/**
 * "Who's calling?": find the customer by mobile, GSTIN or name and start a phone-call visit in one tap. Everything typed
 * travels in POST bodies, never in a URL. `icon` is the top-bar button, `button` the one in the Home customer bar.
 */
export function PhoneOrderSheet({ variant, canOpenOrders }: { variant: 'icon' | 'button'; canOpenOrders: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [looking, setLooking] = useState(false);
  const [searched, setSearched] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const sequence = useRef(0);
  const typed = read(query);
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
        const res = await fetch(lookup ? '/api/customers/lookup' : '/api/customers/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(lookup ? { [kind]: value } : { q: value }),
        });
        if (!res.ok) throw new Error();
        const body = (await res.json()) as { match?: CustomerMatch | null; results?: SearchRow[] };
        if (mine !== sequence.current) return;
        const m = body.match;
        setRows(
          m
            ? [{ id: m.id, name: m.full_name, business: m.business_name, segment: m.segment, lastVisitedAt: m.last_visited_at, openDraftId: m.openDraftId }]
            : (body.results ?? []).slice(0, 6).map((r) => ({ id: r.id, name: r.name, business: r.business, segment: r.segment, lastVisitedAt: r.last_visited_at, openDraftId: r.openDraftId })),
        );
        setSearched(key);
        setError(null);
      } catch {
        if (mine === sequence.current) setError('Could not search. Check the connection and try again.');
      } finally {
        if (mine === sequence.current) setLooking(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [key]);

  // The Home bar has its own "Phone order" button, so the top bar does not repeat it there.
  if (variant === 'icon' && pathname === '/') return null;

  function close() {
    setOpen(false);
    setQuery('');
    setError(null);
  }

  function visit(id: string, draftId?: string) {
    const here = /^\/(products|p)\//.test(pathname) ? pathname : '/catalogue';
    setError(null);
    start(async () => {
      const res = await startCustomerSession(id, undefined, { channel: 'PHONE', next: draftId ? `/orders/${draftId}` : here });
      if (!res.ok) return setError(res.error);
      close();
      router.push(res.data.redirect);
    });
  }

  function newCaller() {
    sessionStorage.setItem(PREFILL_MOBILE_KEY, typed.value);
    const target = '/customers/new?quick=1&channel=PHONE';
    close();
    if (pathname === '/customers/new') window.location.assign(target); // a fresh form reads the number
    else router.push(target);
  }

  const noMatch = searched === key && !looking && rows.length === 0;

  return (
    <>
      {variant === 'icon' ? (
        <button type="button" aria-label="Who's calling?" aria-haspopup="dialog" onClick={() => setOpen(true)} className="press flex size-11 items-center justify-center rounded-full text-ink hover:bg-tint">
          <Phone className="size-[18px]" strokeWidth={1.7} aria-hidden />
        </button>
      ) : (
        <Button variant="outline" aria-haspopup="dialog" onClick={() => setOpen(true)} className="shrink-0 px-5">
          <Phone className="size-4" aria-hidden /> Phone order
        </Button>
      )}

      <Sheet open={open} onClose={close} title="Who's calling?">
        <Input
          type="search"
          name="caller"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          aria-label="Mobile, GSTIN or name"
          placeholder="Mobile, GSTIN or name"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="h-12 text-base"
        />

        <div aria-live="polite" aria-busy={looking} className="flex flex-col gap-2">
          {looking ? (
            <p className="flex items-center gap-2 text-sm text-muted">
              <Loader2 className="size-4 animate-spin" aria-hidden /> Looking…
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}

          {rows.length ? (
            <ul className="flex flex-col gap-2">
              {rows.map((r) => (
                <li key={r.id} className="overflow-hidden rounded-2xl border border-line">
                  <button type="button" disabled={pending} onClick={() => visit(r.id)} className="flex min-h-16 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-tint disabled:opacity-60">
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-ink">{r.business || r.name}</span>
                      <span className="block truncate text-xs text-muted">
                        {r.business ? `${r.name}, ` : ''}last visit {fmtDate.format(new Date(r.lastVisitedAt))}
                      </span>
                    </span>
                    <SegmentBadge segment={r.segment} short />
                  </button>
                  {r.openDraftId && canOpenOrders ? (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => visit(r.id, r.openDraftId!)}
                      className="flex min-h-11 w-full items-center border-t border-line px-4 text-sm font-semibold text-primary hover:bg-tint disabled:opacity-60"
                    >
                      Open draft
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}

          {noMatch ? (
            <div className="flex flex-col gap-3 rounded-2xl border border-dashed border-line-strong p-4">
              <p className="text-sm text-muted">{typed.kind === 'mobile' ? 'No customer has this mobile number.' : 'No customer matches. Try their mobile number.'}</p>
              {typed.kind === 'mobile' && /^[6-9]/.test(typed.value) ? <Button onClick={newCaller}>New caller</Button> : null}
            </div>
          ) : null}
        </div>
      </Sheet>
    </>
  );
}
