'use client';

import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { entryBehind } from '@/lib/back-history';
import { cn } from '@/lib/utils';

type Props = { label: string; className?: string } & (
  | {
      /** The one logical parent of this page. */
      href: string;
      /** Step back through history instead when the parent is the screen just left, so its scroll position and filters survive. */
      preferHistoryBack?: boolean;
      onClick?: never;
    }
  /** A view that opens on its parent's own address (an add form): there is nowhere to go, it only closes. */
  | { onClick: () => void; href?: never; preferHistoryBack?: never }
);

const STYLE =
  'group hit-44 mb-1 -ml-1.5 flex min-h-10 w-fit max-w-full items-center gap-1.5 self-start rounded-full border border-transparent px-3 text-sm font-medium text-ink-2 transition-[color,background-color,border-color,scale] duration-150 hover:border-line/70 hover:bg-tint/80 hover:text-ink active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100';

/**
 * "‹ Parent" at the top left of a child page, right above its title (never in the top bar). It goes exactly one level up, to the
 * page it names, and works as a plain link before the page has hydrated. Top-level sections have none: the dock and menu do that.
 */
export function PageBackLink({ label, className, href, preferHistoryBack, onClick }: Props) {
  const router = useRouter();
  const content = (
    <>
      <ChevronLeft
        className="size-4 shrink-0 transition-transform duration-150 group-hover:-translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
        strokeWidth={1.75}
        aria-hidden
      />
      <span className="truncate">{label}</span>
    </>
  );

  if (href === undefined) {
    return (
      <button type="button" onClick={onClick} className={cn(STYLE, className)}>
        {content}
      </button>
    );
  }

  return (
    <Link
      href={href}
      className={cn(STYLE, className)}
      onClick={(e) => {
        if (!preferHistoryBack || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || entryBehind() !== href) return;
        e.preventDefault();
        // If the step back arrives anywhere but the page this link names, go there directly.
        window.addEventListener('popstate', () => window.location.pathname !== href && router.replace(href), { once: true });
        router.back();
      }}
    >
      {content}
    </Link>
  );
}
