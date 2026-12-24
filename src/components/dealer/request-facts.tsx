import { brandNames } from '@/lib/dealer/shared';
import type { Brand } from '@/lib/types';

/** What an approver checks before saying yes: town, GSTIN, address and the brands asked for (063 returns them). */
export function RequestFacts({ city, gstin, address, brands }: { city?: string | null; gstin?: string | null; address?: string | null; brands: Brand[] }) {
  const facts = [
    { label: 'Town', value: city },
    { label: 'GSTIN', value: gstin },
    { label: 'Address', value: address },
    { label: 'Brands', value: brands.length ? brandNames(brands) : null },
  ];
  return (
    <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-[13px]">
      {facts.map((f) => (
        <div key={f.label} className="contents">
          <dt className="text-muted">{f.label}</dt>
          <dd className={f.value ? 'break-words whitespace-pre-line text-ink-2' : 'text-muted'}>{f.value || 'Not given'}</dd>
        </div>
      ))}
    </dl>
  );
}
