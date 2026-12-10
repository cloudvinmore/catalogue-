'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { backDepth } from '@/lib/back-history';

/** Sections whose sub-pages go up to the section when there is no screen of the app to step back to. */
const SECTIONS = ['/admin/products', '/customers', '/orders', '/pending', '/complaints', '/pickup', '/team', '/dealer/complaints'];

function parentOf(path: string, home: string): string {
  if (/^\/(products|p|catalogue)\//.test(path)) return '/catalogue';
  if (/^\/dealer\/(products|p)\//.test(path)) return '/dealer/catalogue';
  return SECTIONS.find((s) => path.startsWith(`${s}/`)) ?? home;
}

/**
 * The corner Back button of the top bar, for the installed app where there is no browser Back: a 36px hairline circle in a 44px
 * target, then a short divider. Nothing on `home`. On a presented screen (`present`) it shows on a product only and always goes
 * to the catalogue, never through history. It is a link to the parent screen, so it works before the page has hydrated.
 */
export function BackButton({ home = '/', present = false }: { home?: '/' | '/dealer'; present?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  if (pathname === home || (present && !/^\/(products|p)\//.test(pathname))) return null;

  return (
    <>
      <Link
        data-back
        href={present ? '/catalogue' : parentOf(pathname, home)}
        // Going up never adds history: otherwise the parent's Back would return here, and the two would swap for ever.
        replace
        prefetch={false}
        aria-label="Go back"
        title="Back"
        draggable={false}
        onClick={(e) => {
          if (present || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || backDepth() === 0) return;
          e.preventDefault();
          router.back(); // keeps the previous screen's scroll position and filters
        }}
        className="group -ml-1 flex size-11 shrink-0 items-center justify-center rounded-full text-ink-2 select-none [-webkit-touch-callout:none] hover:text-ink"
      >
        <span className="flex size-9 items-center justify-center rounded-full border border-line/80 bg-surface/70 shadow-contact transition-[background-color,scale] duration-150 group-hover:bg-tint/90 group-active:scale-[0.94] motion-reduce:transition-none motion-reduce:group-active:scale-100">
          <ChevronLeft
            className="size-[18px] transition-transform duration-150 group-hover:-translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
            strokeWidth={1.75}
            aria-hidden
          />
        </span>
      </Link>
      <span data-back-divider aria-hidden className="mr-2.5 ml-1.5 h-4 w-px shrink-0 bg-line/70 sm:mr-3 sm:ml-2" />
    </>
  );
}
