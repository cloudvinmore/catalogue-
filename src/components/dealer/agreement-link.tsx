import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { legalPath } from '@/lib/dealer/legal-documents';
import { cn } from '@/lib/utils';

/**
 * The one row that opens the full Partner Agreement. `onOpen` (the consent screen) reads it in place, so nothing on that
 * screen is lost; without it the row opens the agreement's own page, with `from` naming the way back.
 */
export function AgreementLink({ label, detail, onOpen, from, className }: { label: string; detail: string; onOpen?: () => void; from?: 'terms' | 'account'; className?: string }) {
  return (
    <Link
      href={legalPath(from)}
      prefetch={false}
      aria-haspopup={onOpen ? 'dialog' : undefined}
      onClick={
        onOpen
          ? (e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) return;
              e.preventDefault();
              onOpen();
            }
          : undefined
      }
      className={cn('flex min-h-16 items-center gap-3 py-3 transition-colors hover:bg-tint/60', className)}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm leading-snug font-semibold text-ink">{label}</span>
        <span className="mt-0.5 block text-[13px] leading-snug text-muted">{detail}</span>
      </span>
      <ArrowRight className="size-4 shrink-0 text-ink-2" strokeWidth={1.75} aria-hidden />
    </Link>
  );
}
