'use client';

import { useEffect, useState } from 'react';

const EVENT = 'indfurn:flash';

/** A short confirmation that survives the screen changing under it. */
export function showFlash(message: string) {
  window.dispatchEvent(new CustomEvent<string>(EVENT, { detail: message }));
}

/** Mounted once in the app shell. */
export function Flash() {
  const [message, setMessage] = useState('');
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const on = (e: Event) => {
      setMessage((e as CustomEvent<string>).detail);
      clearTimeout(timer);
      timer = setTimeout(() => setMessage(''), 4000);
    };
    window.addEventListener(EVENT, on);
    return () => {
      window.removeEventListener(EVENT, on);
      clearTimeout(timer);
    };
  }, []);
  return (
    <div role="status" className="pointer-events-none fixed inset-x-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 flex justify-center lg:bottom-6">
      {message ? <p className="tick-in rounded-full border border-line bg-surface px-5 py-3 text-sm font-semibold text-ink shadow-float">{message}</p> : null}
    </div>
  );
}
