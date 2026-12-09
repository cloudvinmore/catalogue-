'use client';

import { useEffect } from 'react';
import { clearEnquiry } from '@/lib/dealer/enquiry-storage';

/** On the dealer sign-in door (every sign-out and every sign-in passes it): the last person's enquiry list is forgotten. */
export function ForgetEnquiry() {
  useEffect(() => clearEnquiry(), []);
  return null;
}
