'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronLeft, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { entryBehind } from '@/lib/back-history';

/** Back to wherever the reader came from (or `backHref` on a cold open), and a copy for their records. */
export function LegalToolbar({ backHref }: { backHref: string }) {
  const router = useRouter();
  return (
    <header className="glass sticky top-0 z-20 border-b border-line/70 pt-[env(safe-area-inset-top)] print:hidden">
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-3 px-3 sm:px-6">
        <Link
          href={backHref}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || entryBehind() !== backHref) return;
            e.preventDefault();
            router.back();
          }}
          className="press-sm flex min-h-11 items-center gap-1 rounded-full pr-3 pl-2 text-sm font-semibold text-ink-2 hover:bg-tint hover:text-ink"
        >
          <ChevronLeft className="size-4" strokeWidth={1.75} aria-hidden /> Back
        </Link>
        <Button variant="outline" onClick={() => window.print()}>
          <Printer aria-hidden /> Print / Save PDF
        </Button>
      </div>
    </header>
  );
}
