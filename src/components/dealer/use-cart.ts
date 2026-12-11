'use client';

import { useSyncExternalStore } from 'react';
import {
  enquiryServerSnapshot,
  enquirySnapshot,
  lineKey,
  MAX_ENQUIRY_QTY,
  parseEnquiry,
  readEnquiry,
  subscribeEnquiry,
  writeEnquiry,
  type EnquiryLine,
} from '@/lib/dealer/enquiry-storage';

/*
 * The dealer's cart, as screens use it. It is the same price-free list as before (`lib/dealer/enquiry-storage.ts`): product,
 * colour, SKU and quantity, kept in this browser only.
 */

export const useCartLines = (): EnquiryLine[] => parseEnquiry(useSyncExternalStore(subscribeEnquiry, enquirySnapshot, enquiryServerSnapshot));

const never = () => () => {};
/** False on the server and the first paint, when the cart cannot be read yet and must not be shown as empty. */
export const useHydrated = () => useSyncExternalStore(never, () => true, () => false);

export const clampQty = (qty: number) => Math.min(MAX_ENQUIRY_QTY, Math.max(1, Math.round(qty) || 1));
export const cartPieces = (lines: EnquiryLine[]) => lines.reduce((n, l) => n + l.qty, 0);
export const setCartQty = (key: string, qty: number) => writeEnquiry(readEnquiry().map((l) => (lineKey(l) === key ? { ...l, qty: clampQty(qty) } : l)));
export const removeCartLine = (key: string) => writeEnquiry(readEnquiry().filter((l) => lineKey(l) !== key));
