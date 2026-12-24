'use client';

import { useEffect, useState } from 'react';
import { complaintStamp } from '@/lib/complaints/shared';
import { relativeTime } from '@/lib/relative-time';

/**
 * "5 minutes ago" inside a client component. The first paint is the Indian date and time, the same on the server and in the browser;
 * the relative words come after it and are refreshed every minute, so the two never disagree (React #418).
 */
export function RelativeTime({ iso }: { iso: string }) {
  const [label, setLabel] = useState(() => complaintStamp(iso));
  useEffect(() => {
    const update = () => setLabel(relativeTime(iso));
    update();
    const t = window.setInterval(update, 60_000);
    return () => window.clearInterval(t);
  }, [iso]);
  return <time dateTime={iso}>{label}</time>;
}
