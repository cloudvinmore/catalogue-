'use client';

import { useEffect, useState } from 'react';
import { captureClientDeviceHint, captureClientDeviceHintSync } from '@/lib/device-info';

/**
 * Hidden form input carrying a sanitized client device summary (Device type + OS + Browser/PWA + model when available).
 * Display only: never trusted for authentication or device binding.
 */
export function DeviceHintField({ name = 'device_hint' }: { name?: string }) {
  const [hint, setHint] = useState('');

  useEffect(() => {
    const sync = captureClientDeviceHintSync();
    if (sync) setHint(sync);
    let alive = true;
    void captureClientDeviceHint().then((rich) => {
      if (alive && rich) setHint(rich);
    });
    return () => {
      alive = false;
    };
  }, []);

  return <input type="hidden" name={name} value={hint} />;
}
