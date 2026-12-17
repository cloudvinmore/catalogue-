'use client';

import { useEffect } from 'react';
import { clearEnquiry } from '@/lib/dealer/enquiry-storage';
import { clearSent } from '@/lib/dealer/sent-storage';
import { PUSH_SAVED_KEY } from '@/lib/notifications/shared';
import { clearRecentlyViewed } from '@/lib/recently-viewed-storage';

/** On the dealer sign-in door (every sign-out and every sign-in passes it): the last person's cart, sent list and recently viewed products are forgotten. */
export function ForgetEnquiry() {
  useEffect(() => {
    clearEnquiry();
    clearSent();
    clearRecentlyViewed();
    sessionStorage.removeItem(PUSH_SAVED_KEY); // the next sign-in saves this browser's alerts again
  }, []);
  return null;
}
