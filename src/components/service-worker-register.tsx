'use client';

import { useEffect } from 'react';

/**
 * Registers /sw.js (static assets + offline page only; see public/sw.js). Browsers allow service workers only in a secure
 * context, so this runs on HTTPS and on localhost and quietly does nothing on a plain-HTTP LAN address (http://192.168.x.x:3000).
 * `next dev` does not content-hash its chunk names, so in development the worker is registered in "dev" mode, where it caches
 * nothing (it still serves the offline page, so install and offline behaviour can be tried on localhost).
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    const url = process.env.NODE_ENV === 'production' ? '/sw.js' : '/sw.js?mode=dev';
    navigator.serviceWorker.register(url, { scope: '/' }).catch(() => {
      // Not fatal: the app works the same without it (only installability and the offline page depend on it).
    });
  }, []);
  return null;
}
