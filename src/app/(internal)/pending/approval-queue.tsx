import Link from '@/components/app-link';
import { ImageOff } from 'lucide-react';
import { BrandBadge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { formatINR } from '@/lib/money';
import type { ApprovalRow } from '@/lib/product-approvals';
import { relativeTime } from '@/lib/relative-time';

/** Submitted products and change requests, oldest first. Only whoever publishes products reaches this list. */
export function ApprovalQueue({ rows, urls }: { rows: ApprovalRow[]; urls: Record<string, string> }) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
      {rows.map((r) => (
        <li key={r.key} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:px-5">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-field bg-paper">
              {r.heroPath && urls[r.heroPath] ? (
                <img src={urls[r.heroPath]} alt="" loading="lazy" className="size-full object-cover" />
              ) : (
                <ImageOff className="size-5 text-muted" aria-label="No photo" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{r.name}</p>
              <p className="truncate text-xs text-muted">
                <span translate="no">{r.sku}</span> · {r.colours} {r.colours === 1 ? 'colour' : 'colours'} · {r.kind === 'update' ? 'Change request' : 'New product'}
              </p>
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] tabular-nums text-ink">
                <BrandBadge brand={r.brand} />
                <span>MRP {formatINR(r.mrp)}</span>
                <span>DP {formatINR(r.dp)}</span>
                <span>GST {r.gst}%</span>
              </p>
              <p className="mt-1 text-xs break-words text-muted">
                {r.submitter} · {relativeTime(r.at)}
              </p>
            </div>
          </div>
          <Link href={r.href} className={buttonVariants({ className: 'sm:shrink-0' })}>
            Review &amp; Approve
          </Link>
        </li>
      ))}
    </ul>
  );
}
