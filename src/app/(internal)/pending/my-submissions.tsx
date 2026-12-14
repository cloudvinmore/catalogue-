import Link from '@/components/app-link';
import { ImageOff, PencilLine } from 'lucide-react';
import { StatusDot } from '@/components/ledger';
import { BrandBadge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import type { MediaListItem } from '@/lib/products';
import { PUBLISH_DOT, PUBLISH_LABEL } from '@/lib/publish';
import { relativeTime } from '@/lib/relative-time';

/** One of this person's own price or detail change requests. */
export type OwnUpdate = { id: string; product_id: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; review_note: string | null; created_at: string };

const UPDATE_STATE = {
  PENDING: { label: 'Awaiting approval', dot: 'bg-gold' },
  APPROVED: { label: 'Approved / Live', dot: 'bg-ok' },
  REJECTED: { label: 'Rejected', dot: 'bg-danger' },
} as const;

/** Enough to see recent decisions without the list growing for ever. */
const RECENT = 20;

/**
 * What this person sent and where each one stands: sent back first (with the Manager's note and one tap to fix it), then what
 * is waiting, then what is live or rejected. Rows come from the price-free list.
 */
export function MySubmissions({ products, urls, updates, names }: { products: MediaListItem[]; urls: Record<string, string>; updates: OwnUpdate[]; names: Map<string, MediaListItem> }) {
  const sentBack = products.filter((p) => p.publish_status === 'CHANGES_REQUESTED');
  const waiting = products.filter((p) => p.publish_status === 'PENDING_APPROVAL' || p.publish_status === 'PENDING_PRICING' || p.publish_status === 'PENDING_MEDIA');
  const decided = products.filter((p) => p.publish_status === 'PUBLISHED' || p.publish_status === 'REJECTED').slice(0, RECENT);

  return (
    <>
      {sentBack.length ? (
        <Group title="Changes requested">
          {sentBack.map((p) => (
            <li key={p.id} className="flex flex-col gap-3 px-4 py-4 sm:px-5">
              <Row product={p} urls={urls} />
              {p.review_note ? (
                <p className="rounded-field border border-danger/30 bg-danger/5 px-3 py-2 text-sm break-words text-ink">
                  <span className="font-semibold text-danger">Manager’s note:</span> {p.review_note}
                </p>
              ) : null}
              <Link href={`/pending/products/${p.id}`} className={buttonVariants({ className: 'self-start max-sm:w-full' })}>
                <PencilLine aria-hidden /> Edit &amp; Resubmit
              </Link>
            </li>
          ))}
        </Group>
      ) : null}

      {waiting.length ? (
        <Group title="Waiting">
          {waiting.map((p) => (
            <li key={p.id}>
              <Link href={`/pending/products/${p.id}`} className="press block px-4 py-4 hover:bg-tint sm:px-5">
                <Row product={p} urls={urls} />
              </Link>
            </li>
          ))}
        </Group>
      ) : null}

      {updates.length ? (
        <Group title="Price and detail requests">
          {updates.map((u) => {
            const product = names.get(u.product_id);
            const state = UPDATE_STATE[u.status];
            return (
              <li key={u.id}>
                <Link href={`/admin/products/${u.product_id}`} className="press block px-4 py-4 hover:bg-tint sm:px-5">
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-sm font-semibold">{product?.name ?? 'Product'}</span>
                    <StatusDot dot={state.dot}>{state.label}</StatusDot>
                  </span>
                  <span className="mt-0.5 block text-xs text-muted">Sent {relativeTime(u.created_at)}</span>
                  {u.status === 'REJECTED' && u.review_note ? <span className="mt-1 block text-xs break-words text-danger">{u.review_note}</span> : null}
                </Link>
              </li>
            );
          })}
        </Group>
      ) : null}

      {decided.length ? (
        <Group title="Decided">
          {decided.map((p) => (
            <li key={p.id}>
              <Link href={p.publish_status === 'PUBLISHED' ? `/admin/products/${p.id}` : `/pending/products/${p.id}`} className="press block px-4 py-4 hover:bg-tint sm:px-5">
                <Row product={p} urls={urls} />
                {p.publish_status === 'REJECTED' && p.review_note ? <span className="mt-2 block text-xs break-words text-danger">{p.review_note}</span> : null}
              </Link>
            </li>
          ))}
        </Group>
      ) : null}
    </>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="micro text-muted">{title}</h3>
      <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">{children}</ul>
    </div>
  );
}

function Row({ product: p, urls }: { product: MediaListItem; urls: Record<string, string> }) {
  return (
    <span className="flex items-center gap-3">
      <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-field bg-paper">
        {p.hero_path && urls[p.hero_path] ? <img src={urls[p.hero_path]} alt="" loading="lazy" className="size-full object-cover" /> : <ImageOff className="size-5 text-muted" aria-label="No photo" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{p.name}</span>
        <span className="block truncate text-xs text-muted" translate="no">
          {p.sku_code}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-2">
          <BrandBadge brand={p.brand} />
          <StatusDot dot={PUBLISH_DOT[p.publish_status]}>{p.publish_status === 'PUBLISHED' ? 'Approved / Live' : PUBLISH_LABEL[p.publish_status]}</StatusDot>
        </span>
      </span>
    </span>
  );
}
