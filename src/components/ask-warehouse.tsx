'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Clock3, Minus, PackageSearch, Plus, Send, XCircle } from 'lucide-react';
import { sendStockPing } from '@/app/(internal)/stock-actions';
import { Sheet } from '@/components/sheet';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { ErrorNotice } from '@/components/ui/notice';
import type { DetailVariant } from '@/lib/catalogue-shared';
import { fetchJson } from '@/lib/net';
import { NOTE_MAX, noteProblem, stockAnswerText, timeAgo, type StockCheck } from '@/lib/stock-checks-shared';
import { cn } from '@/lib/utils';

const POLL_MS = 5000;
/** An older answer is no longer a promise about stock, so the product page stops showing it. */
const SHOW_FOR_MS = 4 * 60 * 60_000;

/** The latest ping per colour, newest first. */
function latestPerColour(checks: StockCheck[]): StockCheck[] {
  const seen = new Set<string>();
  return [...checks]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .filter((c) => {
      const key = c.variantId ?? 'product';
      if (seen.has(key) || Date.now() - new Date(c.createdAt).getTime() > SHOW_FOR_MS) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 3);
}

/**
 * "Ask Warehouse" on the product page: a stock question with no price in it, and the live answer underneath.
 * Rendered only for people who may ask (the server decides; the database checks again).
 */
export function AskWarehouse({ productId, productName, variant }: { productId: string; productName: string; variant: DetailVariant | undefined }) {
  const [checks, setChecks] = useState<StockCheck[]>([]);
  const [open, setOpen] = useState(false);

  const merge = useCallback((next: StockCheck) => setChecks((all) => [next, ...all.filter((c) => c.id !== next.id)]), []);

  useEffect(() => {
    const ctrl = new AbortController();
    fetchJson(`/api/stock-checks?productId=${productId}`, { cache: 'no-store', signal: ctrl.signal })
      .then(async (res) => {
        if (!res.ok) return;
        const body = (await res.json()) as { checks?: StockCheck[] };
        setChecks((sent) => [...sent, ...(body.checks ?? []).filter((c) => !sent.some((s) => s.id === c.id))]);
      })
      .catch(() => {}); // no strip is shown; asking again still works
    return () => ctrl.abort();
  }, [productId]);

  const shown = latestPerColour(checks);
  const waiting = shown.filter((c) => c.status === 'PENDING').map((c) => c.id).join(',');

  useEffect(() => {
    if (!waiting) return;
    let alive = true;
    const load = async () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      for (const id of waiting.split(',')) {
        try {
          const res = await fetchJson(`/api/stock-checks/${id}`, { cache: 'no-store' });
          if (!res.ok) continue;
          const body = (await res.json()) as { check?: StockCheck };
          if (alive && body.check && body.check.status !== 'PENDING') merge(body.check);
        } catch {
          // offline for a moment: ask again on the next tick
        }
      }
    };
    const timer = setInterval(load, POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [waiting, merge]);

  return (
    <div className="flex flex-col items-start gap-2.5">
      <Button variant="outline" onClick={() => setOpen(true)}>
        <PackageSearch aria-hidden /> Ask Warehouse
      </Button>

      <ul className="flex w-full flex-col gap-2 empty:hidden" aria-live="polite" aria-label="Stock pings">
        {shown.map((c) => (
          <li key={c.id}>
            <StockStrip check={c} />
          </li>
        ))}
      </ul>

      <Sheet open={open} onClose={() => setOpen(false)} title="Ask Warehouse" note={productName} focusField={false}>
        <PingForm
          productId={productId}
          variant={variant}
          onSent={(c) => {
            merge(c);
            setOpen(false);
          }}
        />
      </Sheet>
    </div>
  );
}

const TONE: Record<StockCheck['status'], string> = {
  PENDING: 'border-line bg-tint/60 text-ink',
  AVAILABLE: 'border-ok/25 bg-ok/[0.06] text-ok',
  PARTIAL: 'border-accent/30 bg-accent/[0.08] text-accent-strong',
  OUT_OF_STOCK: 'border-danger/25 bg-danger/[0.05] text-danger',
};

function StockStrip({ check: c }: { check: StockCheck }) {
  const Icon = c.status === 'PENDING' ? Clock3 : c.status === 'OUT_OF_STOCK' ? XCircle : CheckCircle2;
  return (
    // keyed on the status: the answer settles in where the waiting line was
    <div key={c.status} className={cn('tick-in flex items-start gap-2.5 rounded-card border px-3.5 py-3', TONE[c.status])}>
      <Icon className={cn('mt-0.5 size-[18px] shrink-0', c.status === 'PENDING' && 'animate-pulse text-muted motion-reduce:animate-none')} aria-hidden />
      <div className="min-w-0">
        <p className="text-sm font-semibold">{stockAnswerText(c)}</p>
        <p className="mt-0.5 text-xs text-ink-2 tabular-nums">
          {c.colorName ? `${c.colorName} · ` : ''}
          Asked for {c.requestedQty} · {timeAgo(c.respondedAt ?? c.createdAt)}
        </p>
        {c.warehouseNote ? <p className="mt-1 text-[13px] break-words text-ink">Warehouse: {c.warehouseNote}</p> : null}
      </div>
    </div>
  );
}

function PingForm({ productId, variant, onSent }: { productId: string; variant: DetailVariant | undefined; onSent: (c: StockCheck) => void }) {
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = noteProblem(note.trim());

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const res = await sendStockPing({ productId, variantId: variant?.id ?? null, qty, note });
      if (!res.ok) return setError(res.error);
      onSent(res.data);
    } catch {
      setError('The connection dropped before the ping was sent. Reconnect, then send it again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form noValidate onSubmit={send} className="flex flex-col gap-4">
      {variant ? (
        <p className="flex items-center gap-2.5 text-sm text-ink-2">
          <span className="size-6 shrink-0 rounded-tag ring-1 ring-ink/15" style={{ background: variant.color_hex ?? 'var(--tint)' }} aria-hidden />
          <span className="min-w-0 break-words">
            {variant.color_name} <span className="text-muted tabular-nums">· {variant.variant_sku}</span>
          </span>
        </p>
      ) : null}

      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] font-semibold text-ink-2">Quantity</span>
        <div role="group" aria-label="Quantity" className="inline-flex h-11 items-center rounded-full border border-field bg-paper">
          <button type="button" aria-label="One fewer" disabled={qty <= 1} onClick={() => setQty((q) => Math.max(1, q - 1))} className="press-sm flex size-11 items-center justify-center rounded-full hover:bg-tint disabled:opacity-35">
            <Minus className="size-4" aria-hidden />
          </button>
          <input
            aria-label="Quantity"
            name="qty"
            autoComplete="off"
            inputMode="numeric"
            value={qty}
            onFocus={(e) => e.target.select()} // typing replaces the number instead of adding a digit to it
            onChange={(e) => {
              const n = Math.floor(Number(e.target.value.replace(/\D/g, '')));
              setQty(Number.isFinite(n) && n > 0 ? Math.min(9999, n) : 1);
            }}
            className="w-14 bg-transparent text-center text-base font-semibold tabular-nums"
          />
          <button type="button" aria-label="One more" onClick={() => setQty((q) => Math.min(9999, q + 1))} className="press-sm flex size-11 items-center justify-center rounded-full hover:bg-tint">
            <Plus className="size-4" aria-hidden />
          </button>
        </div>
      </div>

      <Field label="Short note (optional)" error={problem ?? undefined}>
        <Input name="note" autoComplete="off" maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>

      {error && error !== problem ? <ErrorNotice title="Not sent">{error}</ErrorNotice> : null}

      <Button type="submit" size="lg" disabled={busy}>
        <Send aria-hidden /> {busy ? 'Sending…' : 'Send Stock Ping'}
      </Button>
    </form>
  );
}
