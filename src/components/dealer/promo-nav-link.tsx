'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Tag } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Clean top-bar Promotions entry for the Dealer Portal (rendered ONLY when Promotions is live & has in-stock models for this firm).
 * Fits comfortably alongside INDFURN, Bell, and Settings avatar from 375px up with a 44px touch target.
 */
export function DealerPromoNavLink({ label = 'Promotions' }: { label?: string }) {
  const pathname = usePathname();
  const active = pathname === '/dealer/promotions' || pathname.startsWith('/dealer/promotions/');
  return (
    <Link
      href="/dealer/promotions"
      aria-current={active ? 'page' : undefined}
      className={cn(
        'press-sm hit-44 inline-flex h-9 max-w-[9.5rem] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:max-w-none sm:px-3.5 sm:text-[13px]',
        active
          ? 'border-primary bg-primary text-on-primary'
          : 'border-gold/45 bg-gold-soft/55 text-gold-ink hover:border-gold/70 hover:bg-gold-soft',
      )}
    >
      <Tag className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">{label}</span>
    </Link>
  );
}
