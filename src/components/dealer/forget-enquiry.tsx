'use client';

import { useEffect } from 'react';
import { clearEnquiry } from '@/lib/dealer/enquiry-storage';
import { PUSH_SAVED_KEY } from '@/lib/notifications/shared';

/** On the dealer sign-in door (every sign-out and every sign-in passes it): the last person's enquiry list is forgotten. */
export function ForgetEnquiry() {
  useEffect(() => {
    clearEnquiry();
    sessionStorage.removeItem(PUSH_SAVED_KEY); // the next sign-in saves this browser's alerts again
  }, []);
  return null;
}
