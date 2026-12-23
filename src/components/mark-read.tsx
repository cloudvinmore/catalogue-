'use client';

import { useEffect } from 'react';
import { useBell } from '@/components/pending-count';
import { markNotificationsRead } from '@/lib/notifications/actions';

/** Put on a page that shows one thing: opening it (not prefetching it) reads the alerts about it. */
export function MarkRead({ entityId }: { entityId: string }) {
  const { setBell } = useBell();
  useEffect(() => {
    void markNotificationsRead(entityId)
      .then((read) => {
        if (read) setBell((b) => ({ ...b, unread: Math.max(0, b.unread - read) }));
      })
      .catch(() => {});
  }, [entityId, setBell]);
  return null;
}
