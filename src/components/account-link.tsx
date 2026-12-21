'use client';

import { usePathname } from 'next/navigation';
import Link from '@/components/app-link';
import { Avatar } from '@/components/avatar';
import { cn } from '@/lib/utils';

/**
 * The signed-in person's round portrait, one tap to Settings (/account: Digital ID card, Show QR where eligible, password,
 * passkeys, notifications, install, owner company rules, Sign out).
 */
export function AccountLink({ fullName, avatarUrl }: { fullName: string; avatarUrl: string | null }) {
  const onAccount = usePathname() === '/account';
  return (
    <Link
      href="/account"
      aria-label="Settings"
      aria-current={onAccount ? 'page' : undefined}
      title={`Settings, ${fullName}`}
      className="group press flex size-11 shrink-0 items-center justify-center rounded-full"
    >
      <Avatar
        name={fullName}
        src={avatarUrl}
        className={cn('size-9 transition-shadow duration-200 group-hover:ring-2 group-hover:ring-line-strong group-focus-visible:ring-2 group-focus-visible:ring-primary sm:size-11', onAccount && 'ring-2 ring-primary')}
      />
    </Link>
  );
}
