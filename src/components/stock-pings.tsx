'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, ImageOff, PackageSearch } from 'lucide-react';
import { answerStockPing } from '@/app/(internal)/stock-actions';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts, useStockPingCount } from '@/components/pending-count';
import { Button, buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input } from '@/components/ui/form';
import { ErrorNotice } from '@/components/ui/notice';
import { fetchJson } from '@/lib/net';
import { NOTE_MAX, noteProblem, stockAnswerText, timeAgo, type StockAnswer, type StockCheck } from '@/lib/stock-checks-shared';
import { cn } from '@/lib/utils';

/*
 * The Warehouse side of "Ask Warehouse": price-free cards with one-tap answers. Used by /despatch and the /scan alert.
 */

const POLL_MS = 8000;

/** The live list. `initial` = what the server rendered; null = fetch on mount. */
export function useStockPings(initial: StockCheck[] | null) {
  const [pings, setPings] = useState<StockCheck[]>(initial ?? []);
  const [loaded, setLoaded] = useState(initial !== null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (initial) setPings(initial);
  }, [initial]);

  const load = useCallback(async () => {
    if (document.visibilityState !== 'visible' || !navigator.onLine) return;
    try {
      const res = await fetchJson('/api/stock-checks', { cache: 'no-store' });
      const body = (await res.json()) as { checks?: StockCheck[] };
      if (!res.ok || !body.checks) return setFailed(true);
      setPings(body.checks);
      setLoaded(true);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (!initial) void load();
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
    // `initial` only decides whether to fetch straight away
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const replace = useCallback((next: StockCheck) => setPings((all) => all.map((p) => (p.id === next.id ? next : p))), []);
  return { pings, loaded, failed, reload: load, replace };
}

export function StockPingList({ state }: { state: ReturnType<typeof useStockPings> }) {
  const { pings, loaded, failed, reload, replace } = state;
  return (
    <div className="flex flex-col gap-3">
      {failed ? (
        <ErrorNotice title="Stock pings did not refresh" onRetry={() => void reload()}>
          Check the connection, then try again.
        </ErrorNotice>
      ) : null}
      {pings.length ? (
        <ul className="flex flex-col gap-3">
          {pings.map((p) => (
            <li key={p.id}>
              <PingCard ping={p} onAnswered={replace} />
            </li>
          ))}
        </ul>
      ) : loaded ? (
        <EmptyState icon={<PackageSearch />} title="No stock pings">
          Questions from the showroom in the last 48 hours appear here.
        </EmptyState>
      ) : !failed ? (
        <p role="status" className="py-6 text-center text-sm text-muted">
          Loading stock pings…
        </p>
      ) : null}
    </div>
  );
}

const ANSWERED: Record<StockAnswer, string> = {
  AVAILABLE: 'border-ok/25 bg-ok/[0.06] text-ok',
  PARTIAL: 'border-accent/30 bg-accent/[0.08] text-accent-strong',
  OUT_OF_STOCK: 'border-danger/25 bg-danger/[0.05] text-danger',
};

function PingCard({ ping, onAnswered }: { ping: StockCheck; onAnswered: (p: StockCheck) => void }) {
  const [note, setNote] = useState('');
  const [partial, setPartial] = useState<string | null>(null); // the typed quantity while Partial is open
  const [busy, setBusy] = useState<StockAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const noteError = noteProblem(note.trim());
  const partialQty = Number(partial);
  const partialOk = Number.isInteger(partialQty) && partialQty >= 1 && partialQty < ping.requestedQty;

  async function answer(status: StockAnswer) {
    if (noteError) return setError(noteError);
    setBusy(status);
    setError(null);
    try {
      const res = await answerStockPing({ id: ping.id, status, availableQty: status === 'PARTIAL' ? partialQty : null, note });
      if (!res.ok) return setError(res.error);
      onAnswered(res.data);
      showFlash(`Answered: ${stockAnswerText(res.data)}`);
      refreshPendingCounts();
    } catch {
      setError('The connection dropped before the answer was saved. Reconnect, then try again.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className="flex flex-col gap-3.5 rounded-card border border-line bg-surface p-4 sm:p-5" aria-label={`${ping.productName}, ${ping.requestedQty} asked`}>
      <div className="flex gap-3.5">
        {ping.imageUrl ? (
          <img src={ping.imageUrl} alt="" width={72} height={72} loading="lazy" className="size-[72px] shrink-0 rounded-card border border-line bg-tint object-cover object-[50%_72%]" />
        ) : (
          <span className="flex size-[72px] shrink-0 items-center justify-center rounded-card border border-line bg-tint text-muted">
            <ImageOff className="size-5" aria-hidden />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h3 className="leading-snug font-semibold break-words text-ink">{ping.productName}</h3>
          <p className="mt-0.5 text-sm text-muted">
            {ping.colorName ? `${ping.colorName} · ` : ''}
            <span translate="no" className="tracking-[0.04em] tabular-nums">
              {ping.sku}
            </span>
          </p>
          <p className="mt-1 text-xs text-muted tabular-nums" suppressHydrationWarning>
            {ping.requestedByName ?? 'Staff'}
            {ping.requestedByCode ? ` (${ping.requestedByCode})` : ''} · {timeAgo(ping.createdAt)}
          </p>
          {ping.customerLabel ? <p className="mt-0.5 text-xs break-words text-ink-2">For {ping.customerLabel}</p> : null}
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[11px] text-muted">Asked</p>
          <p className="text-2xl leading-tight font-bold text-ink tabular-nums">{ping.requestedQty}</p>
        </div>
      </div>

      {ping.salesNote ? <p className="rounded-field bg-tint/60 px-3 py-2.5 text-sm break-words text-ink-2">{ping.salesNote}</p> : null}

      {ping.status !== 'PENDING' ? (
        <div className={cn('tick-in rounded-card border px-3.5 py-3', ANSWERED[ping.status])}>
          <p className="text-sm font-semibold">{stockAnswerText(ping)}</p>
          <p className="mt-0.5 text-xs text-ink-2" suppressHydrationWarning>
            {ping.respondedByName ?? 'Warehouse'}
            {ping.respondedAt ? ` · ${timeAgo(ping.respondedAt)}` : ''}
          </p>
          {ping.warehouseNote ? <p className="mt-1 text-[13px] break-words text-ink">{ping.warehouseNote}</p> : null}
        </div>
      ) : (
        <>
          <Field label="Note to sales (optional)" error={noteError ?? undefined}>
            <Input name="warehouse-note" autoComplete="off" maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>

          <div className="grid grid-cols-3 gap-2">
            <Button size="lg" className="bg-ok px-2 text-[13px] hover:bg-ok/90" disabled={busy !== null} onClick={() => answer('AVAILABLE')}>
              {busy === 'AVAILABLE' ? 'Sending…' : 'In Stock ✓'}
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="border-accent/40 px-2 text-[13px] text-accent-strong"
              aria-expanded={partial !== null}
              disabled={busy !== null || ping.requestedQty < 2}
              onClick={() => setPartial((v) => (v === null ? '' : null))}
            >
              Partial
            </Button>
            <Button size="lg" variant="outline" className="border-danger/35 px-2 text-[13px] text-danger" disabled={busy !== null} onClick={() => answer('OUT_OF_STOCK')}>
              {busy === 'OUT_OF_STOCK' ? 'Sending…' : 'Out of Stock'}
            </Button>
          </div>

          {partial !== null ? (
            <form
              noValidate
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (partialOk) void answer('PARTIAL');
                else setError(`Enter at least 1 and fewer than ${ping.requestedQty} pieces.`);
              }}
            >
              <Field label={`Pieces available (1 to ${ping.requestedQty - 1})`} className="min-w-0 flex-1">
                <Input autoFocus name="available" inputMode="numeric" autoComplete="off" className="tabular-nums" value={partial} onChange={(e) => setPartial(e.target.value.replace(/\D/g, '').slice(0, 4))} />
              </Field>
              <Button type="submit" disabled={busy !== null}>
                <Check aria-hidden /> {busy === 'PARTIAL' ? 'Sending…' : 'Send Partial'}
              </Button>
            </form>
          ) : null}

          {error && error !== noteError ? <ErrorNotice title="Not sent">{error}</ErrorNotice> : null}
        </>
      )}
    </article>
  );
}

/**
 * The compact alert at the top of /scan whenever pings wait. With despatch rights it opens the Stock Pings tab; without, the
 * cards open right here.
 */
export function StockPingAlert({ canDespatch }: { canDespatch: boolean }) {
  const waiting = useStockPingCount();
  const [open, setOpen] = useState(false);
  if (!waiting && !open) return null;
  const label = waiting === 1 ? '1 stock ping waiting' : `${waiting} stock pings waiting`;
  return (
    <div className="flex flex-col gap-3">
      <div role="status" className="flex items-center gap-3 rounded-card border border-accent/30 bg-accent/[0.08] py-2.5 pr-2.5 pl-3.5">
        <PackageSearch className="size-5 shrink-0 text-accent-strong" aria-hidden />
        <p className="min-w-0 flex-1 text-sm font-semibold text-ink tabular-nums">{label}</p>
        {canDespatch ? (
          <Link href="/despatch?tab=pings" className={buttonVariants({ size: 'default' })}>
            Reply
          </Link>
        ) : (
          <Button aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? 'Hide' : 'Reply'}
          </Button>
        )}
      </div>
      {open ? <InlinePings /> : null}
    </div>
  );
}

function InlinePings() {
  const state = useStockPings(null);
  return <StockPingList state={state} />;
}
