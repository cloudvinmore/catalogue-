import Link from '@/components/app-link';
import { ImageOff } from 'lucide-react';
import { StatusDot, ledgerRow } from '@/components/ledger';
import { BrandBadge } from '@/components/ui/badge';
import type { MediaListItem } from '@/lib/products';
import { PUBLISH_DOT, PUBLISH_LABEL } from '@/lib/publish';

/** Products on their way to the catalogue. Rows come from the price-free list, so nothing here can show a price. */
export function ProductQueue({ products, urls, showSender = false }: { products: MediaListItem[]; urls: Record<string, string>; showSender?: boolean }) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
      {products.map((p) => (
        <li key={p.id}>
          <Link href={p.publish_status === 'PUBLISHED' ? `/admin/products/${p.id}` : `/pending/products/${p.id}`} className={`${ledgerRow} flex items-center gap-3`}>
            <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-field bg-paper">
              {p.hero_path && urls[p.hero_path] ? (
                <img src={urls[p.hero_path]} alt="" loading="lazy" className="size-full object-cover" />
              ) : (
                <ImageOff className="size-5 text-muted" aria-label="No photo" />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{p.name}</span>
              <span className="block truncate text-xs text-muted">
                <span translate="no">{p.sku_code}</span>
                {`, ${p.colours} ${p.colours === 1 ? 'colour' : 'colours'}`}
                {showSender && p.submitted_by_name ? `, from ${p.submitted_by_name}` : ''}
              </span>
              <span className="mt-1 flex flex-wrap items-center gap-2">
                <BrandBadge brand={p.brand} />
                {/* Every product to complete is live, so only the others say where they stand. */}
                {p.publish_status === 'PUBLISHED' ? null : <StatusDot dot={PUBLISH_DOT[p.publish_status]}>{PUBLISH_LABEL[p.publish_status]}</StatusDot>}
              </span>
              {p.missing?.length ? <span className="mt-1 block text-[13px] font-medium break-words text-ink">{addWhat(p.missing)}</span> : null}
              {p.publish_status === 'CHANGES_REQUESTED' && p.review_note ? <span className="mt-1 line-clamp-2 block text-xs break-words text-danger">{p.review_note}</span> : null}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

const PLAIN: Record<string, string> = { MOQ: 'minimum order' };
/** "Add minimum order & packing". */
function addWhat(missing: string[]) {
  const words = missing.map((m) => PLAIN[m] ?? m.toLowerCase());
  return `Add ${words.length > 1 ? `${words.slice(0, -1).join(', ')} & ${words.at(-1)}` : words[0]}`;
}
