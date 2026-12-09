import Link from 'next/link';
import { MessageSquareWarning } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { STAFF_STATUS_TEXT } from '@/lib/complaints/shared';
import type { ComplaintRow } from '@/lib/complaints/internal';

const date = (iso: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(iso));

/** Open complaints for staff. Links to the working page; shows no inspection data. */
export function ComplaintList({ rows, empty = 'No open complaints' }: { rows: ComplaintRow[]; empty?: string }) {
  if (!rows.length) {
    return (
      <EmptyState icon={<MessageSquareWarning />} title={empty}>
        Complaints your dealers register show up here.
      </EmptyState>
    );
  }
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
      {rows.map((c) => (
        <li key={c.id}>
          <Link href={`/complaints/${c.id}`} className="flex min-h-16 flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-tint/50">
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">
                <span className="tabular-nums">{c.token_no}</span> · {c.firm}
              </span>
              <span className="block truncate text-xs text-muted">
                {c.item ?? 'No product named'} · {date(c.created_at)}
              </span>
            </span>
            <Badge>{STAFF_STATUS_TEXT[c.status]}</Badge>
          </Link>
        </li>
      ))}
    </ul>
  );
}
