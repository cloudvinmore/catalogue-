'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Fingerprint, Lock, LogOut } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { SETTLE } from '@/components/motion/presets';
import { signOut } from '@/app/login/actions';
import { ThemeToggle } from '@/components/theme-toggle';
import { LockNowButton } from '@/components/locked-note';
import { Avatar } from '@/components/avatar';

/** Phones and tablets: initials of the signed-in person, their name and department, Appearance, Face ID and Sign out. From 1024px the sidebar footer has these. */
export function AccountMenu({ fullName, role, department, avatarUrl }: { fullName: string; role: string; department: string | null; avatarUrl: string | null }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={`Account, ${fullName}`}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="press flex size-11 items-center justify-center rounded-full"
      >
        <Avatar name={fullName} src={avatarUrl} className="size-11" />
      </button>
      <AnimatePresence>
      {open ? (
        <m.div
          initial={{ opacity: 0, scale: 0.96, y: -4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.98, y: -2, transition: { duration: 0.14 } }}
          transition={SETTLE}
          className="absolute top-full right-0 z-50 mt-2 w-64 origin-top-right rounded-2xl border border-line bg-surface p-2 shadow-float"
        >
          <div className="border-b border-line px-3 pt-2 pb-3">
            <p className="font-semibold text-ink">{fullName}</p>
            <p className="text-xs text-muted">{role}</p>
            {department && department !== role ? <p className="text-xs text-muted">{department}</p> : null}
          </div>
          <ThemeToggle variant="row" className="mt-1" />
          <Link href="/account" onClick={() => setOpen(false)} className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 text-sm font-medium text-ink hover:bg-tint/60">
            <Fingerprint className="size-4 text-muted" /> Account, Face ID and fingerprint
          </Link>
          <LockNowButton className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 text-sm font-medium text-ink hover:bg-tint/60">
            <Lock className="size-4 text-muted" aria-hidden /> Lock now
          </LockNowButton>
          <form action={signOut}>
            <button type="submit" className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 text-sm font-medium text-ink hover:bg-tint/60">
              <LogOut className="size-4 text-muted" /> Sign out
            </button>
          </form>
        </m.div>
      ) : null}
      </AnimatePresence>
    </div>
  );
}
