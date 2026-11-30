'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Fingerprint, LogOut } from 'lucide-react';
import { signOut } from '@/app/login/actions';

/** Phone-only account button: who is signed in, and Sign out. Desktop shows this in the sidebar. */
export function AccountMenu({ name, role }: { name: string; role: string }) {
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
    <div ref={ref} className="relative md:hidden">
      <button
        type="button"
        aria-label="Account"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex size-11 items-center justify-center rounded-full bg-ink text-sm font-semibold text-white"
      >
        {name.slice(0, 1).toUpperCase()}
      </button>
      {open ? (
        <div className="absolute top-full right-0 mt-2 w-56 rounded-2xl border border-line bg-white p-2 shadow-lg">
          <div className="px-3 py-2">
            <p className="font-semibold">{name}</p>
            <p className="text-sm text-muted">{role}</p>
          </div>
          <Link href="/account" onClick={() => setOpen(false)} className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium hover:bg-ink/5">
            <Fingerprint className="size-4" /> Face ID / fingerprint
          </Link>
          <form action={signOut}>
            <button type="submit" className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium hover:bg-ink/5">
              <LogOut className="size-4" /> Sign out
            </button>
          </form>
        </div>
      ) : null}
    </div>
  );
}
