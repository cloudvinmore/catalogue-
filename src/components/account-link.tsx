'use client';

import { usePathname } from 'next/navigation';
import Link from '@/components/app-link';
import { Avatar } from '@/components/avatar';
import { cn } from '@/lib/utils';

/**
 * The signed-in person's round portrait, one tap to /account (role, department, Staff ID, Show my card QR, password, passkeys,
 * notifications, this device, Sign out). It replaced the old avatar dropdown (2026-12-19): Account is this link, Lock now is its
 * own top-bar button, and "Show my card QR" and Sign out live on /account.
 */
export function AccountLink({ fullName, avatarUrl, owner = false }: { fullName: string; avatarUrl: string | null; owner?: boolean }) {
  const onAccount = usePathname() === '/account';
  return (
    <Link
      href="/account"
      aria-label={owner ? 'Account & settings' : 'My account'}
      aria-current={onAccount ? 'page' : undefined}
      title={`${owner ? 'Account & settings' : 'My account'}, ${fullName}`}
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
