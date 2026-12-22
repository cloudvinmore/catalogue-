'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';

/** Two revealed buttons of 80px each. */
export const TRAY_WIDTH = 160;
/** Movement that ends a long press and decides which way a drag is going. */
const SLOP = 10;
const HOLD_MS = 450;
/** A release at least this fast (px per ms) decides on its own, however far the row has travelled. */
const FLICK = 0.45;
/** Released further open than this share of the buttons, the row stays open. */
const OPEN_AT = 0.4;

type Drag = {
  pointer: number;
  x: number;
  y: number;
  /** Where the row stood when the finger took it. */
  base: number;
  offset: number;
  mode: 'undecided' | 'swipe' | 'ignored';
  lastX: number;
  lastT: number;
  speed: number;
};

const shift = (px: number) => (px ? `translate3d(${px}px, 0, 0)` : '');

function offsetOf(el: HTMLElement): number {
  const t = getComputedStyle(el).transform;
  return t === 'none' ? 0 : new DOMMatrixReadOnly(t).m41;
}

/**
 * Swipe left and long press for one list row, on touch and pen only (a mouse has hover actions and a right click). The row
 * follows the finger by writing `transform` straight to the element, so nothing renders while it moves; React hears only where
 * it came to rest. The browser keeps vertical scrolling (`touch-action: pan-y` on the element) and cancels the pointer when it
 * starts one. Touches that begin inside `[data-no-swipe]` are left alone.
 */
export function useRowGestures({
  enabled,
  selecting,
  open,
  onSwipeStart,
  onOpenChange,
  onLongPress,
  onMenu,
}: {
  /** false for anyone who may not hide or delete: no handler is attached at all. */
  enabled: boolean;
  selecting: boolean;
  open: boolean;
  onSwipeStart: () => void;
  onOpenChange: (open: boolean) => void;
  onLongPress: () => void;
  onMenu: (x: number, y: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The click that follows a swipe or a long press must not open the product. */
  const swallow = useRef(false);
  const byTouch = useRef(false);

  const endHold = () => {
    if (hold.current) clearTimeout(hold.current);
    hold.current = null;
  };
  useEffect(() => endHold, []);

  useLayoutEffect(() => {
    if (ref.current && drag.current?.mode !== 'swipe') ref.current.style.transform = shift(open ? -TRAY_WIDTH : 0);
  }, [open]);

  function settle(toOpen: boolean) {
    const el = ref.current;
    if (!el) return;
    delete el.dataset.dragging;
    el.dataset.open = String(toOpen);
    el.style.transform = shift(toOpen ? -TRAY_WIDTH : 0);
    onOpenChange(toOpen);
  }

  function take(el: HTMLElement, d: Drag) {
    d.mode = 'swipe';
    swallow.current = true;
    el.dataset.dragging = '';
    el.style.transform = shift(d.base);
    el.setPointerCapture(d.pointer);
    onSwipeStart();
  }

  function release(e: React.PointerEvent, cancelled: boolean) {
    endHold();
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    drag.current = null;
    if (d.mode !== 'swipe') return;
    // A finger that stopped before lifting has no speed left.
    const speed = cancelled || e.timeStamp - d.lastT > 100 ? 0 : d.speed;
    settle(speed < -FLICK ? true : speed > FLICK ? false : d.offset < -TRAY_WIDTH * OPEN_AT);
  }

  if (!enabled) return { ref, handlers: {} };

  const handlers: React.HTMLAttributes<HTMLDivElement> = {
    onPointerDown(e) {
      byTouch.current = e.pointerType !== 'mouse';
      swallow.current = false;
      endHold();
      if (!byTouch.current || !e.isPrimary || selecting) return;
      if ((e.target as Element).closest('[data-no-swipe]')) return;
      const el = e.currentTarget;
      const at = offsetOf(el);
      const d: Drag = { pointer: e.pointerId, x: e.clientX, y: e.clientY, base: at, offset: at, mode: 'undecided', lastX: e.clientX, lastT: e.timeStamp, speed: 0 };
      drag.current = d;
      // Still settling: the finger catches it where it is.
      if (Math.abs(at - (open ? -TRAY_WIDTH : 0)) > 1) return take(el, d);
      hold.current = setTimeout(() => {
        hold.current = null;
        d.mode = 'ignored';
        swallow.current = true;
        onLongPress();
      }, HOLD_MS);
    },
    onPointerMove(e) {
      const d = drag.current;
      if (!d || d.pointer !== e.pointerId || d.mode === 'ignored') return;
      const el = e.currentTarget;
      if (d.mode === 'undecided') {
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        if (Math.hypot(dx, dy) <= SLOP) return;
        endHold();
        // Only a clearly sideways drag takes the row, and a closed row only opens leftwards.
        if (Math.abs(dx) <= SLOP || Math.abs(dx) < Math.abs(dy) * 1.5 || (d.base === 0 && dx > 0)) {
          d.mode = 'ignored';
          return;
        }
        // Measured from here, so the row does not jump by the slop.
        d.x = e.clientX;
        d.lastX = e.clientX;
        d.lastT = e.timeStamp;
        take(el, d);
        return;
      }
      const raw = d.base + e.clientX - d.x;
      // Nothing to the right of rest; past the buttons the row gives way slowly.
      d.offset = raw > 0 ? 0 : raw < -TRAY_WIDTH ? -TRAY_WIDTH + (raw + TRAY_WIDTH) * 0.25 : raw;
      el.style.transform = shift(d.offset);
      const dt = e.timeStamp - d.lastT;
      if (dt > 0) d.speed = (e.clientX - d.lastX) / dt;
      d.lastX = e.clientX;
      d.lastT = e.timeStamp;
    },
    onPointerUp: (e) => release(e, false),
    onPointerCancel: (e) => release(e, true),
    onClickCapture(e) {
      // `detail` is 0 for a click made with the keyboard: that one is always meant.
      const afterGesture = swallow.current && e.detail !== 0;
      swallow.current = false;
      if (!afterGesture && !open) return;
      e.preventDefault();
      e.stopPropagation();
      if (!afterGesture) onOpenChange(false);
    },
    onKeyDownCapture() {
      byTouch.current = false;
    },
    onContextMenu(e) {
      // A long press is ours: the browser's link menu never opens over it.
      if (byTouch.current) return e.preventDefault();
      if (selecting) return;
      e.preventDefault();
      // Opened from the keyboard there may be no pointer position: use the focused control's.
      const box = (e.target as Element).getBoundingClientRect();
      onMenu(e.clientX || box.left + 24, e.clientY || box.top + box.height / 2);
    },
  };

  return { ref, handlers };
}
