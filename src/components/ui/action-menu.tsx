'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from '@/components/app-link';
import { Check, MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** One entry of a menu: a link (`href`) or something that happens on this page (`onSelect`). */
export type ActionMenuItem = {
  key: string;
  label: string;
  /** Drawn instead of `label` (a brand wordmark); `label` stays the accessible name. */
  content?: React.ReactNode;
  icon?: React.ReactNode;
  /** A destructive entry: drawn in the danger colour. It still opens its own confirmation. */
  tone?: 'danger';
  /** A trailing count (`CountBadge`). */
  badge?: React.ReactNode;
  /** Single-choice menus (an order, a brand): the item is a `menuitemradio` and the chosen one carries a check. */
  selected?: boolean;
  /** Replace the current history entry (filter links) instead of pushing a new one. */
  replace?: boolean;
  /** Control scroll reset on navigation (defaults to Next's behavior). */
  scroll?: boolean;
} & ({ href: string; onSelect?: never } | { onSelect: () => void; href?: never });

const ITEM =
  'press-sm flex min-h-11 w-full items-center gap-3 rounded-field px-3 text-left text-sm font-semibold text-ink transition-colors hover:bg-tint focus-visible:bg-tint focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-ink-2';
const MENU_W = 256;
const GAP = 8;
/** A row (`min-h-11`), the menu's padding and border, and its tallest height (`max-h` below). */
const ROW_H = 44;
const MENU_PAD = 14;
const MENU_MAX = 448;

/** A phone call, or another site such as WhatsApp. */
const OUTSIDE = /^(tel:|https?:)/;

/** Arrow keys, Home and End over a menu's entries. */
function stepFocus(e: React.KeyboardEvent, menu: HTMLElement | null) {
  const entries = Array.from(menu?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []);
  if (!entries.length) return;
  const at = entries.indexOf(document.activeElement as HTMLElement);
  const next = e.key === 'ArrowDown' ? (at + 1) % entries.length : e.key === 'ArrowUp' ? (at - 1 + entries.length) % entries.length : e.key === 'Home' ? 0 : e.key === 'End' ? entries.length - 1 : -1;
  if (next < 0) return;
  e.preventDefault();
  entries[next].focus();
}

/**
 * A small menu under a button (above it when the screen has no room below). By default the `⋯` overflow of a page header (the page keeps one primary action beside its title and
 * everything secondary sits here); with `trigger` any pill (the catalogue's order and brand menus). The menu is drawn in a portal
 * with a fixed position under the trigger, so a scrolling row never clips it; it takes focus, moves with the arrow keys, Home and End,
 * and closes on Escape (focus returns to the trigger), a tap outside, a pick, a scroll of the page or a resize.
 * Lists only what the caller passes: the page decides what this person may open.
 */
export function ActionMenu({
  items,
  label = 'More actions',
  className,
  trigger,
  quiet = false,
}: {
  items: ActionMenuItem[];
  /** The menu's accessible name (and the `⋯` button's). */
  label?: string;
  className?: string;
  /** A pill trigger instead of `⋯`: its content and classes (it is still a 44px-tall button). */
  trigger?: { content: React.ReactNode; className?: string };
  /** A borderless `⋯`, on a card where the one main button carries the outline. */
  quiet?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useLayoutEffect(() => {
    if (!open) return;
    const r = triggerRef.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.min(MENU_W, window.innerWidth - 2 * GAP);
    // Right-aligned to a `⋯` (it sits at a header's end), left-aligned to a pill; always kept on screen.
    const wanted = trigger ? r.left : r.right - width;
    // Opens upwards when there is no room below (a trigger low on a phone): a scroll closes the menu, so it could not be reached.
    const height = Math.min(items.length * ROW_H + MENU_PAD, window.innerHeight * 0.7, MENU_MAX);
    const below = r.bottom + GAP;
    const up = below + height > window.innerHeight - GAP && r.top - GAP - height >= GAP;
    setPos({ top: up ? r.top - GAP - height : below, left: Math.max(GAP, Math.min(wanted, window.innerWidth - width - GAP)) });
  }, [open, trigger, items.length]);

  useEffect(() => {
    if (!open || !pos) return;
    const selected = menu.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    (selected ?? menu.current?.querySelector<HTMLElement>('[role^="menuitem"]'))?.focus({ preventScroll: true });
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!triggerRef.current?.contains(t) && !menu.current?.contains(t)) setOpen(false);
    };
    const shut = () => setOpen(false);
    document.addEventListener('pointerdown', away);
    window.addEventListener('resize', shut);
    window.addEventListener('scroll', shut, { passive: true });
    return () => {
      document.removeEventListener('pointerdown', away);
      window.removeEventListener('resize', shut);
      window.removeEventListener('scroll', shut);
    };
  }, [open, pos]);

  if (!items.length) return null;
  const radio = items.some((i) => i.selected !== undefined);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
      return;
    }
    if (e.key === 'Tab') {
      close(true);
      return;
    }
    stepFocus(e, menu.current);
  };

  const triggerProps = {
    ref: triggerRef,
    'aria-haspopup': 'menu' as const,
    'aria-expanded': open,
    'aria-controls': open ? menuId : undefined,
    onClick: () => setOpen((v) => !v),
    onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (e.key === 'ArrowDown' && !open) {
        e.preventDefault();
        setOpen(true);
      }
    },
  };

  return (
    <div className={cn('relative shrink-0', className)}>
      {trigger ? (
        <button type="button" aria-label={label} className={trigger.className} {...triggerProps}>
          {trigger.content}
        </button>
      ) : (
        <Button variant={quiet ? 'ghost' : 'outline'} size="icon" aria-label={label} {...triggerProps}>
          <MoreHorizontal aria-hidden />
        </Button>
      )}
      {open && pos
        ? createPortal(
            <div
              ref={menu}
              id={menuId}
              role="menu"
              aria-label={label}
              onKeyDown={onKeyDown}
              style={{ top: pos.top, left: pos.left, width: Math.min(MENU_W, window.innerWidth - 2 * GAP) }}
              className="fade-in fixed z-[70] max-h-[min(70dvh,28rem)] overflow-y-auto rounded-card border border-line bg-surface p-1.5 shadow-float"
            >
              {items.map((it) => {
                const body = (
                  <>
                    {it.icon}
                    <span className="min-w-0 flex-1 truncate">{it.content ?? it.label}</span>
                    {it.badge}
                    {radio ? <Check aria-hidden className={cn('ml-auto !text-primary', !it.selected && 'invisible')} /> : null}
                  </>
                );
                const role = radio ? 'menuitemradio' : 'menuitem';
                const checked = radio ? Boolean(it.selected) : undefined;
                return it.href !== undefined && OUTSIDE.test(it.href) ? (
                  <a key={it.key} href={it.href} {...(it.href.startsWith('http') ? { target: '_blank', rel: 'noreferrer' } : {})} role={role} tabIndex={-1} className={ITEM} onClick={() => setOpen(false)}>
                    {body}
                  </a>
                ) : it.href !== undefined ? (
                  <Link key={it.key} href={it.href} replace={it.replace} scroll={it.scroll} role={role} aria-checked={checked} aria-label={it.content ? it.label : undefined} tabIndex={-1} className={cn(ITEM, it.tone === 'danger' && 'text-danger [&_svg]:text-danger')} onClick={() => setOpen(false)}>
                    {body}
                  </Link>
                ) : (
                  <button
                    key={it.key}
                    type="button"
                    role={role}
                    aria-checked={checked}
                    aria-label={it.content ? it.label : undefined}
                    tabIndex={-1}
                    className={cn(ITEM, it.tone === 'danger' && 'text-danger [&_svg]:text-danger')}
                    onClick={() => {
                      setOpen(false);
                      it.onSelect();
                    }}
                  >
                    {body}
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

/**
 * The same menu at a point on the screen: a right click (or the keyboard's menu key). Mount it to open it. Escape, Tab, a tap
 * outside, a scroll or a resize close it, and focus goes back to where it was.
 */
export function PointMenu({
  at,
  items,
  label,
  onClose,
}: {
  at: { x: number; y: number };
  items: { key: string; label: string; icon?: React.ReactNode; tone?: 'danger'; onSelect: () => void }[];
  label: string;
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const came = useRef<HTMLElement | null>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useLayoutEffect(() => {
    const el = menu.current;
    if (!el) return;
    // Kept whole on screen, whichever corner was clicked.
    const left = Math.max(GAP, Math.min(at.x, window.innerWidth - el.offsetWidth - GAP));
    const top = Math.max(GAP, Math.min(at.y, window.innerHeight - el.offsetHeight - GAP));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    came.current = document.activeElement as HTMLElement | null;
    el.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [at.x, at.y]);

  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node)) close.current();
    };
    const shut = () => close.current();
    document.addEventListener('pointerdown', away);
    window.addEventListener('resize', shut);
    window.addEventListener('scroll', shut, { passive: true });
    return () => {
      document.removeEventListener('pointerdown', away);
      window.removeEventListener('resize', shut);
      window.removeEventListener('scroll', shut);
    };
  }, []);

  const back = () => {
    came.current?.focus({ preventScroll: true });
    onClose();
  };

  return createPortal(
    <div
      ref={menu}
      role="menu"
      aria-label={label}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === 'Escape' || e.key === 'Tab') {
          e.preventDefault();
          back();
        } else stepFocus(e, menu.current);
      }}
      className="fade-in fixed z-[70] w-48 rounded-card border border-line bg-surface p-1.5 shadow-float"
    >
      {items.map((it) => (
        <button
          key={it.key}
          type="button"
          role="menuitem"
          tabIndex={-1}
          className={cn(ITEM, it.tone === 'danger' && 'text-danger [&_svg]:text-danger')}
          onClick={() => {
            // Focus first: the dialog that may open returns to it.
            back();
            it.onSelect();
          }}
        >
          {it.icon}
          <span className="min-w-0 flex-1 truncate">{it.label}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}
