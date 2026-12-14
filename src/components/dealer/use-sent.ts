'use client';

import { useSyncExternalStore } from 'react';
import { justSentSnapshot, parseJustSent, parseSent, sentServerSnapshot, sentSnapshot, subscribeSent, type JustSent, type SentEnquiry } from '@/lib/dealer/sent-storage';

/** What this phone has sent, newest first. */
export const useSentEnquiries = (): SentEnquiry[] => parseSent(useSyncExternalStore(subscribeSent, sentSnapshot, sentServerSnapshot));

/** The enquiry just sent from this tab, with its message, until the dealer closes the card. */
export const useJustSent = (): JustSent | null => parseJustSent(useSyncExternalStore(subscribeSent, justSentSnapshot, sentServerSnapshot));
