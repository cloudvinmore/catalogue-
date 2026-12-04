'use client';

import { useEffect, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { EASE_ARCH } from '@/components/motion/presets';

const EVENT = 'indfurn:flash';

/** A short confirmation that survives the screen changing under it. */
export function showFlash(message: string) {
  window.dispatchEvent(new CustomEvent<string>(EVENT, { detail: message }));
}

/** Mounted once in the app shell. Glides up 10px as it arrives and sinks 6px as it leaves (exit quicker than entry). */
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
    <div role="status" className="pointer-events-none fixed inset-x-4 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-50 flex justify-center lg:bottom-6">
      <AnimatePresence mode="popLayout">
        {message ? (
          <m.p
            key={message}
            initial={{ opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.32, ease: EASE_ARCH } }}
            exit={{ opacity: 0, y: 6, scale: 0.99, transition: { duration: 0.18, ease: EASE_ARCH } }}
            className="rounded-full border border-line bg-surface px-5 py-3 text-sm font-semibold text-ink shadow-float"
          >
            {message}
          </m.p>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
