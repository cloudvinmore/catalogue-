'use client';

import { useEffect, useRef } from 'react';
import NextLink from 'next/link';
import { useRouter } from 'next/navigation';
import type { PrefetchKind } from 'next/dist/client/components/router-reducer/router-reducer-types';

/** A finger that is only scrolling is told apart in this time (the browser then sends `pointercancel`). */
const SCROLL_GUARD_MS = 30;

/*
 * Skeleton only. Without a kind, `router.prefetch` loads the WHOLE page: on a product that means its prices, a dealer-price audit
 * row and a counted view before anybody opened it. `auto` stops at the route's `loading.tsx` and never runs the page.
 */
const SKELETON_ONLY = 'auto' as PrefetchKind;

/**
 * next/link for product tiles. Links in a grid are not prefetched (24 or more of them are on screen); this asks for the page's
 * empty skeleton as the finger goes down, so it is there, or nearly, when the tap lands.
 */
export function TapLink({ onPointerDown, onPointerCancel, onClick, ...props }: Omit<React.ComponentProps<typeof NextLink>, 'href'> & { href: string }) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const { href } = props;
  const stop = () => clearTimeout(timer.current);
  useEffect(() => stop, []);

  return (
    <NextLink
      {...props}
      onPointerDown={(e) => {
        onPointerDown?.(e);
        stop();
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        timer.current = setTimeout(() => router.prefetch(href, { kind: SKELETON_ONLY }), e.pointerType === 'mouse' ? 0 : SCROLL_GUARD_MS);
      }}
      onPointerCancel={(e) => {
        onPointerCancel?.(e);
        stop();
      }}
      onClick={(e) => {
        onClick?.(e);
        stop(); // the page itself is on its way now
      }}
    />
  );
}
