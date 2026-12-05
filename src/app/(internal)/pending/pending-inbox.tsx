'use client';

import { useState } from 'react';
import { SearchX } from 'lucide-react';
import { StatusDot } from '@/components/ledger';
import { SearchField } from '@/components/search-field';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import type { PermissionSet, RequestRole } from '@/lib/auth/permissions';
import type { MediaListItem } from '@/lib/products';
import { matchesWords, searchKey, searchWords } from '@/lib/search-normalize';
import { ROLE_LABEL } from '@/lib/types';
import type { MediaStaff } from '../admin/staff-media/staff-media-view';
import { ProductQueue } from './product-queue';
import { StaffPhotoQueue } from './staff-photo-queue';
import { StaffRequests, type PendingStaffRequest } from './staff-requests';

/** One of this person's own new-staff requests. */
export type SentStaffRequest = {
  id: string;
  employee_code: string;
  full_name: string;
  department: string | null;
  target_role: RequestRole;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  review_note: string | null;
};

const REQUEST_STATE = {
  PENDING: { label: 'Waiting for the manager', dot: 'bg-gold' },
  APPROVED: { label: 'Approved', dot: 'bg-ok' },
  REJECTED: { label: 'Rejected', dot: 'bg-danger' },
} as const;

/** Product rows come from the price-free list, so nothing passed in here can carry a price. */
type Queue =
  | { kind: 'products'; products: MediaListItem[]; urls: Record<string, string> }
  | { kind: 'staff-photo'; staff: MediaStaff[] }
  | { kind: 'staff-verify'; requests: PendingStaffRequest[]; holder?: PermissionSet }
  | { kind: 'mine'; products: MediaListItem[]; urls: Record<string, string>; requests: SentStaffRequest[] };

/** A shorter list is read at a glance. */
const SEARCH_FROM = 4;

const productKey = (p: MediaListItem) => searchKey([p.name, p.sku_code]);
const personKey = (p: { full_name: string; employee_code: string; department: string | null }) => searchKey([p.full_name, p.employee_code, p.department]);

/** The active tab's list, with a search box once it is long enough to need one. */
export function PendingInbox(queue: Queue) {
  const [q, setQ] = useState('');
  const total =
    queue.kind === 'products'
      ? queue.products.length
      : queue.kind === 'staff-photo'
        ? queue.staff.length
        : queue.kind === 'staff-verify'
          ? queue.requests.length
          : queue.products.length + queue.requests.length;
  const searchable = total >= SEARCH_FROM;
  // A box that has gone (the queue got short) must not keep filtering.
  const words = searchable ? searchWords(q) : [];
  const by = <T,>(rows: T[], key: (row: T) => string) => (words.length ? rows.filter((r) => matchesWords(key(r), words)) : rows);

  let found = total;
  let list: React.ReactNode;
  if (queue.kind === 'products') {
    const products = by(queue.products, productKey);
    found = products.length;
    list = <ProductQueue products={products} urls={queue.urls} showSender />;
  } else if (queue.kind === 'staff-photo') {
    const staff = by(queue.staff, personKey);
    found = staff.length;
    list = <StaffPhotoQueue staff={staff} />;
  } else if (queue.kind === 'staff-verify') {
    const requests = by(queue.requests, personKey);
    found = requests.length;
    list = <StaffRequests requests={requests} holder={queue.holder} />;
  } else {
    const products = by(queue.products, productKey);
    const requests = by(queue.requests, personKey);
    found = products.length + requests.length;
    list = (
      <div className="flex flex-col gap-5">
        {products.length ? (
          <div className="flex flex-col gap-2">
            <h3 className="micro text-muted">Products</h3>
            <ProductQueue products={products} urls={queue.urls} />
          </div>
        ) : null}
        {requests.length ? (
          <div className="flex flex-col gap-2">
            <h3 className="micro text-muted">New staff</h3>
            <SentRequests requests={requests} />
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {searchable ? (
        <SearchField
          name="pending-search"
          label="Search this list by name, SKU, Staff ID or department"
          placeholder={queue.kind === 'products' ? 'Name or SKU…' : queue.kind === 'mine' ? 'Name, SKU or Staff ID…' : 'Name, Staff ID or department…'}
          value={q}
          onChange={setQ}
        />
      ) : null}
      {words.length ? (
        <p role="status" className="text-sm text-muted tabular-nums">
          Showing {found} of {total}
        </p>
      ) : null}
      {words.length && !found ? <EmptyState icon={<SearchX />} title="Nothing matches" actions={<Button onClick={() => setQ('')}>Clear search</Button>} /> : list}
    </div>
  );
}

function SentRequests({ requests }: { requests: SentStaffRequest[] }) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
      {requests.map((r) => {
        const state = REQUEST_STATE[r.status];
        return (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3.5 sm:px-5">
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{r.full_name}</span>
              <span className="block text-xs text-muted">
                <span translate="no">{r.employee_code}</span> · {ROLE_LABEL[r.target_role]}
              </span>
              {r.status === 'REJECTED' && r.review_note ? <span className="block text-xs break-words text-danger">{r.review_note}</span> : null}
            </span>
            <StatusDot dot={state.dot}>{state.label}</StatusDot>
          </li>
        );
      })}
    </ul>
  );
}
