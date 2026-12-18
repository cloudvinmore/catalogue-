'use client';

import { useEffect } from 'react';

/**
 * Web deterrents for internal staff other than the owner, while their app is on screen: no photo menu (right click or long press
 * "Save image"), no dragging a photo out, and the desktop print and save-page shortcuts do nothing. Browser menus and screenshots
 * stay out of reach; the watermark is what traces those.
 *
 * What it leaves alone, on purpose: dragging a photo tile to reorder it (its tile is `draggable`, as in the product form), text
 * fields, and every PDF the app builds itself (quotations, lookbooks, vouchers, ID cards, QR sheets are saved by a click on the
 * app's own button, never by a keyboard shortcut or by the browser's print dialog).
 */
export function StaffShield() {
  useEffect(() => {
    const photo = (e: Event) => {
      if (e.target instanceof HTMLImageElement) e.preventDefault();
    };
    const drag = (e: Event) => {
      // A photo inside a tile that is meant to be dragged (reordering product photos) keeps working.
      if (e.target instanceof HTMLImageElement && !e.target.closest('[draggable="true"]')) e.preventDefault();
    };
    const shortcut = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && (key === 'p' || key === 's')) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener('contextmenu', photo);
    document.addEventListener('dragstart', drag);
    window.addEventListener('keydown', shortcut, true);
    return () => {
      document.removeEventListener('contextmenu', photo);
      document.removeEventListener('dragstart', drag);
      window.removeEventListener('keydown', shortcut, true);
    };
  }, []);
  return null;
}
