'use client';

import { useEffect } from 'react';
import { markNotificationsRead } from '@/lib/notifications/actions';

/** Put on a page that shows one thing: opening it (not prefetching it) reads the alerts about it. */
export function MarkRead({ entityId }: { entityId: string }) {
  useEffect(() => void markNotificationsRead(entityId).catch(() => {}), [entityId]);
  return null;
}
