'use client';

import Link from 'next/link';
import { useState } from 'react';
import { FileText, Loader2, MessageSquareWarning, ShoppingBag } from 'lucide-react';
import { useCartLines } from '@/components/dealer/use-cart';
import { CountBadge } from '@/components/count-badge';
import { fetchLookbookPdf } from '@/lib/lookbook-client';
import { LOOKBOOK_MAX_PRODUCTS } from '@/lib/lookbook-shared';

const TILE = 'press flex min-h-24 w-full min-w-0 flex-col items-center justify-center gap-1.5 rounded-card border border-line bg-surface px-1.5 py-3 text-center shadow-contact hover:border-line-strong';

/**
 * Home's shortcuts. The lookbook is the price-free PDF: of the cart when it holds something, else of the new arrivals
 * on the screen. `openComplaints` is null while complaints are closed for the firm (044): there is no tile then.
 */
export function HomeActions({ openComplaints, arrivalIds }: { openComplaints: number | null; arrivalIds: string[] }) {
  const lines = useCartLines();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fromCart = lines.length > 0;
  const ids = [...new Set(fromCart ? lines.map((l) => l.productId) : arrivalIds)].slice(0, LOOKBOOK_MAX_PRODUCTS);

  const lookbook = async () => {
    setError(null);
    setBusy(true);
    try {
      const { blob, filename } = await fetchLookbookPdf({ productIds: ids }, '/api/dealer/lookbook-pdf');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not build the lookbook. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <ul className={`grid gap-2 sm:gap-3 ${openComplaints === null ? 'grid-cols-2' : 'grid-cols-3'}`}>
        <li className="min-w-0">
          <Link href="/dealer/enquiry" className={TILE}>
            <Icon count={lines.length}>
              <ShoppingBag />
            </Icon>
            <Label name="Cart" note={fromCart ? `${lines.length} ${lines.length === 1 ? 'item' : 'items'}` : 'Empty'} />
          </Link>
        </li>
        <li className="min-w-0">
          <button type="button" onClick={() => void lookbook()} disabled={busy || ids.length === 0} className={`${TILE} disabled:opacity-50`}>
            <Icon>{busy ? <Loader2 className="animate-spin" /> : <FileText />}</Icon>
            <Label name="Lookbook PDF" note={busy ? 'Preparing…' : fromCart ? 'Your cart' : 'New arrivals'} />
          </button>
        </li>
        {openComplaints === null ? null : (
          <li className="min-w-0">
            <Link href="/dealer/complaints" className={TILE}>
              <Icon count={openComplaints}>
                <MessageSquareWarning />
              </Icon>
              <Label name="Complaints" note={openComplaints ? `${openComplaints} open` : 'None open'} />
            </Link>
          </li>
        )}
      </ul>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** The note under the name says the number in words, so the badge itself is decoration. */
function Icon({ count = 0, children }: { count?: number; children: React.ReactNode }) {
  return (
    <span aria-hidden className="relative grid place-items-center text-primary [&_svg]:size-5">
      {children}
      <CountBadge n={count} className="absolute -top-2 -right-3.5" />
    </span>
  );
}

function Label({ name, note }: { name: string; note: string }) {
  return (
    <span className="flex max-w-full flex-col">
      <span className="text-[13px] leading-tight font-semibold">{name}</span>
      <span className="truncate text-[11px] leading-snug text-muted tabular-nums">{note}</span>
    </span>
  );
}
