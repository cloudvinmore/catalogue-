'use client';

import { useEffect } from 'react';

/**
 * Web deterrents for the dealer app, while it is on screen: no photo menu (right click or long press), no dragging a photo out,
 * and the desktop print and save-page shortcuts do nothing. Browser menus and screenshots stay out of reach; the watermark is
 * what traces those.
 */
export function DealerShield() {
  useEffect(() => {
    const photo = (e: Event) => {
      if (e.target instanceof HTMLImageElement) e.preventDefault();
    };
    const shortcut = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && (key === 'p' || key === 's')) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener('contextmenu', photo);
    document.addEventListener('dragstart', photo);
    window.addEventListener('keydown', shortcut, true);
    return () => {
      document.removeEventListener('contextmenu', photo);
      document.removeEventListener('dragstart', photo);
      window.removeEventListener('keydown', shortcut, true);
    };
  }, []);
  return null;
}
