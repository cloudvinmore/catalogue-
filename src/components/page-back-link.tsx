'use client';

import { useEffect, useState } from 'react';
import Link from '@/components/app-link';
import { usePathname, useRouter } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { entryBehind } from '@/lib/back-history';
import { cn } from '@/lib/utils';

type Props = { label: string; className?: string } & (
  | {
      /** The one logical parent of this page. */
      href: string;
      /** Step back through history instead when the parent is the screen just left, so its scroll position and filters survive. */
      preferHistoryBack?: boolean;
      /**
       * Product pages: also step back when the screen just left is another product of the same app, so a walk through Similar
       * products unwinds one product at a time (the link then reads "Back"), or when it is Home, where a banner or New
       * arrivals opened the product (it then reads "Home").
       */
      throughProducts?: boolean;
      onClick?: never;
    }
  /** A view that opens on its parent's own address (an add form): there is nowhere to go, it only closes. */
  | { onClick: () => void; href?: never; preferHistoryBack?: never; throughProducts?: never }
);

const STYLE =
  'group hit-44 mb-1 -ml-1.5 flex min-h-10 w-fit max-w-full items-center gap-1.5 self-start rounded-full border border-transparent px-3 text-sm font-medium text-ink-2 transition-[color,background-color,border-color,scale] duration-150 hover:border-line/70 hover:bg-tint/80 hover:text-ink active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100';

/** A product page of the app `parent` belongs to (`/catalogue` or `/dealer/catalogue`). */
const isProductPath = (path: string, parent: string) => new RegExp(`^${parent.startsWith('/dealer/') ? '/dealer' : ''}/(products|p)/[^/]+$`).test(path);

/** Home of the app `parent` belongs to. */
const homeOf = (parent: string) => (parent.startsWith('/dealer/') ? '/dealer' : '/');

/**
 * "‹ Parent" at the top left of a child page, right above its title (never in the top bar). It goes exactly one level up, to the
 * page it names, and works as a plain link before the page has hydrated. Top-level sections have none: the dock and menu do that.
 */
export function PageBackLink({ label, className, href, preferHistoryBack, throughProducts, onClick }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  // The product (or Home) behind this one, known only in the browser: the server and the first paint show the parent.
  const [previous, setPrevious] = useState<string | null>(null);
  useEffect(() => {
    if (!throughProducts || !href) return;
    const behind = entryBehind();
    setPrevious(behind && behind !== pathname && (behind === homeOf(href) || isProductPath(behind, href)) ? behind : null);
  }, [throughProducts, href, pathname]);
  const fromHome = href !== undefined && previous === homeOf(href);
  const content = (
    <>
      <ChevronLeft
        className="size-4 shrink-0 transition-transform duration-150 group-hover:-translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
        aria-hidden
      />
      <span className="truncate">{fromHome ? 'Home' : previous ? 'Back' : label}</span>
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
      href={fromHome ? previous! : href}
      className={cn(STYLE, className)}
      onClick={(e) => {
        const target = previous ?? href;
        if (!preferHistoryBack || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || entryBehind() !== target) return;
        e.preventDefault();
        // If the step back arrives anywhere but where this link meant, go to the parent directly.
        window.addEventListener('popstate', () => window.location.pathname !== target && router.replace(href), { once: true });
        router.back();
      }}
    >
      {content}
    </Link>
  );
}
