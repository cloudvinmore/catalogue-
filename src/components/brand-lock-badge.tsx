import { Lock } from 'lucide-react';
import { BRAND_VIEW_LABEL, type BrandView } from '@/lib/catalogue-shared';

/**
 * Stands where the brand switcher used to be while a customer visit is open: the catalogue is the one chosen for that visit and
 * cannot be changed from here, so it is a plain note, not a control. To show another catalogue, close the session and start a new one.
 */
export function BrandLockBadge({ brand, customerName }: { brand: BrandView; customerName: string }) {
  return (
    <p role="status" translate="no" className="inline-flex max-w-full items-center gap-2 self-start rounded-full border border-line bg-tint px-4 py-2 text-xs font-semibold text-ink-2">
      <Lock className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">
        {BRAND_VIEW_LABEL[brand]} · Locked to {customerName}
      </span>
    </p>
  );
}
