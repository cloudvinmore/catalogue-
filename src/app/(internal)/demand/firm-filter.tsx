'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Select } from '@/components/ui/form';

/** Narrows the recent list to one dealer firm. The product search in the address is kept. */
export function FirmFilter({ firms, value, q }: { firms: { id: string; name: string; code: string }[]; value: string; q: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Select
      aria-label="Dealer firm"
      value={value}
      aria-busy={pending || undefined}
      onChange={(e) => {
        const sp = new URLSearchParams();
        if (e.target.value) sp.set('firm', e.target.value);
        if (q) sp.set('q', q);
        const s = sp.toString();
        start(() => router.replace(s ? `/demand?${s}` : '/demand', { scroll: false }));
      }}
    >
      <option value="">All dealers</option>
      {firms.map((f) => (
        <option key={f.id} value={f.id}>
          {f.name} ({f.code})
        </option>
      ))}
    </Select>
  );
}
