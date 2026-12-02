'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Fingerprint, LogOut } from 'lucide-react';
import { signOut } from '@/app/login/actions';
import { ThemeToggle } from '@/components/theme-toggle';
import { initialsOf } from '@/lib/utils';

/** Phone-only account button: initials of the signed-in person, their name and department, Sign out. Desktop shows this in the sidebar. */
export function AccountMenu({ fullName, role, department }: { fullName: string; role: string; department: string | null }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const initials = initialsOf(fullName);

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
        className="flex size-10 items-center justify-center rounded-full bg-primary text-xs font-semibold tracking-wide text-on-primary transition-opacity hover:opacity-90"
      >
        {initials}
      </button>
      {open ? (
        <div className="absolute top-full right-0 z-50 mt-2 w-64 origin-top-right rounded-2xl border border-line bg-surface p-2 shadow-float">
          <div className="border-b border-line px-3 pt-2 pb-3">
            <p className="font-semibold text-ink">{fullName}</p>
            <p className="text-xs text-muted">{role}</p>
            {department && department !== role ? <p className="text-xs text-muted">{department}</p> : null}
          </div>
          <ThemeToggle variant="row" className="mt-1" />
          <Link href="/account" onClick={() => setOpen(false)} className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium hover:bg-tint/60">
            <Fingerprint className="size-4" /> Face ID / fingerprint
          </Link>
          <form action={signOut}>
            <button type="submit" className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium hover:bg-tint/60">
              <LogOut className="size-4" /> Sign out
            </button>
          </form>
        </div>
      ) : null}
    </div>
  );
}
