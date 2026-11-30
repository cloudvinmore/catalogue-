'use client';

import { useEffect } from 'react';
import { recordInterest } from '@/app/(internal)/customers/actions';

/** Renders nothing. While presenting to a customer, quietly adds this product (and its categories) to their visit, once per visit. */
export function InterestTracker({ productId, visitId }: { productId: string; visitId: string }) {
  useEffect(() => {
    const key = `indfurn.interest.${visitId}.${productId}`;
    if (window.sessionStorage.getItem(key)) return;
    window.sessionStorage.setItem(key, '1');
    void recordInterest(productId);
  }, [productId, visitId]);
  return null;
}
