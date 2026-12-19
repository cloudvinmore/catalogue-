'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { MessageSquareWarning } from 'lucide-react';
import { CountBadge } from '@/components/count-badge';
import { cn } from '@/lib/utils';

/**
 * The dealer top bar's Complaints icon, for the firm owner and team logins alike. The badge counts open tickets; a breathing
 * ring says a decision, an assignment, a credit note or a pickup QR is waiting. It is 44px, so with the wordmark and the
 * 44px avatar it fits a 375px header.
 */
export function DealerComplaintsButton({ open, attention }: { open: number; attention: boolean }) {
  const pathname = usePathname();
  const active = pathname === '/dealer/complaints' || pathname.startsWith('/dealer/complaints/');
  const label = `Complaints, ${open} open${attention ? ', update waiting' : ''}`;
  return (
    <Link
      href="/dealer/complaints"
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      className={cn('press-sm relative grid size-11 shrink-0 place-items-center rounded-full text-ink-2', active && 'bg-tint text-primary', attention && 'animate-[breathe_2.4s_ease-in-out_infinite] motion-reduce:animate-none')}
    >
      <MessageSquareWarning className="size-5" strokeWidth={active ? 2 : 1.6} aria-hidden />
      <CountBadge n={open} className="absolute top-0.5 right-0 ring-2 ring-paper" />
    </Link>
  );
}
