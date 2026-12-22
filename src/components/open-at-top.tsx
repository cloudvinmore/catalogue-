'use client';

import { useLayoutEffect } from 'react';
import { claimForwardArrival } from '@/lib/back-history';

/**
 * A product opened by going forward starts at the top, also from a link at the foot of another product. Back and Forward are
 * left alone, so their scroll position is restored. Give it `key={product.id}`.
 */
export function OpenAtTop() {
  useLayoutEffect(() => {
    if (!claimForwardArrival()) return;
    // The link that was tapped must not pull the page back down to itself.
    if (document.activeElement instanceof HTMLAnchorElement) document.activeElement.blur();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);
  return null;
}
