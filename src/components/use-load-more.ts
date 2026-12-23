'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { PHOTO_LINKS_EXPIRED } from '@/components/photo-link-recovery';
import type { NextBatch } from '@/lib/load-more';

type Card = { id: string };
/** What is on screen: the cards, and `read`, the rows taken from the server so far (the next batch starts there). */
type Loaded<T> = { items: T[]; read: number; hasMore: boolean; total: number };

/*
 * Loaded depth per list, in this tab's memory only (a full page load empties it, nothing is stored). On Back the router draws
 * the screen from its own cache, which holds the first batch alone: without this the later batches, and so the scroll position,
 * would be lost.
 */
const kept = new Map<string, Loaded<Card>>();

/** One card as the server sent it, apart from what changes on its own (a re-signed photo address, "Updated 3m ago"). */
const fingerprint = (card: Card) => JSON.stringify({ ...card, heroUrl: undefined, recency: undefined });

/** `longer` still starts with exactly these cards: same products, same names, same prices (or the same lack of them). */
const startsWith = <T extends Card>(longer: T[], first: T[]) => longer.length >= first.length && first.every((card, i) => fingerprint(card) === fingerprint(longer[i]));

/**
 * Appends batches under a server-rendered first batch without navigating. The caller remounts it (`key={scope}`) when the
 * filters or the viewer change. `param` is written into the address with replaceState, which the router takes without asking
 * the server for anything, so a reload or Back draws the same depth.
 */
export function useLoadMore<T extends Card>({
  scope,
  first,
  total,
  hasMore,
  path,
  param,
  load,
}: {
  scope: string;
  first: T[];
  total: number;
  hasMore: boolean;
  path: string;
  param: string;
  load: (offset: number) => Promise<NextBatch<T>>;
}) {
  const router = useRouter();
  // The address being drawn (on a push the window's own address is still the previous screen's here).
  const asked = Number(useSearchParams().get(param)) || 0;
  const fromServer: Loaded<T> = { items: first, read: first.length, hasMore, total };
  const [list, setList] = useState<Loaded<T>>(() => {
    const saved = kept.get(scope) as Loaded<T> | undefined;
    // Only for an address that itself says "more than this" (Back to it): a fresh visit starts at batch 1.
    return saved && asked > first.length && saved.read > first.length && startsWith(saved.items, first) ? saved : fromServer;
  });

  // The server sent this list again (a refresh). Keep the later batches only if the screen still starts with what it sent.
  const [seen, setSeen] = useState(first);
  if (seen !== first) {
    setSeen(first);
    // The server's own cards are taken as sent, so a re-signed photo address replaces the old one.
    setList(list.read >= first.length && startsWith(list.items, first) ? { ...list, items: [...first, ...list.items.slice(first.length)], total, hasMore: list.read < total } : fromServer);
  }

  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  async function more() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      const batch = await load(list.read);
      if (!batch.ok) {
        setError(batch.error);
        router.refresh(); // signed out or switched off: let the server say where to go
        return;
      }
      if (batch.scope !== scope) {
        // Prices, brand lock or visit changed under this screen (another tab): drop every batch and let the server draw it again.
        kept.delete(scope);
        router.refresh();
        return;
      }
      const have = new Set(list.items.map((card) => card.id));
      const next: Loaded<T> = {
        items: [...list.items, ...batch.items.filter((card) => !have.has(card.id))],
        read: list.read + batch.items.length,
        hasMore: batch.hasMore,
        total: batch.total,
      };
      kept.set(scope, next);
      setList(next);
    } catch {
      setError('Unable to load more products. Check your connection and try again.');
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  // Photo links expired on a page left open: a refresh renews the first batch only, so read the later ones again for theirs.
  // Cards, order and scroll position stay as they are.
  const latest = useRef({ read: list.read, load });
  latest.current = { read: list.read, load };
  useEffect(() => {
    async function renew() {
      const { read, load } = latest.current;
      const links = new Map<string, unknown>();
      try {
        for (let offset = first.length; offset < read; ) {
          const batch = await load(offset);
          if (!batch.ok || batch.scope !== scope || batch.items.length === 0) break;
          for (const card of batch.items) links.set(card.id, (card as { heroUrl?: unknown }).heroUrl);
          offset += batch.items.length;
        }
      } catch {
        return; // no connection: the cards stay as they are
      }
      if (links.size === 0) return;
      setList((now) => {
        const next = { ...now, items: now.items.map((card) => (links.has(card.id) ? { ...card, heroUrl: links.get(card.id) } : card)) };
        kept.set(scope, next);
        return next;
      });
    }
    const onExpired = () => void renew();
    window.addEventListener(PHOTO_LINKS_EXPIRED, onExpired);
    return () => window.removeEventListener(PHOTO_LINKS_EXPIRED, onExpired);
  }, [scope, first.length]);

  // The address follows the screen. In an effect, so the server action has left the router's queue (a history write while it is
  // still there makes Next refetch the page), and never while a navigation is on its way (the write would cancel the tap).
  useEffect(() => {
    if (list.read <= first.length) return;
    const url = new URL(window.location.href);
    if (url.pathname !== path || url.searchParams.get(param) === String(list.read)) return;
    if (document.documentElement.dataset.nav === 'loading') return;
    url.searchParams.set(param, String(list.read));
    window.history.replaceState(null, '', url);
  }, [list.read, asked, first.length, path, param]);

  return { items: list.items, total: list.total, hasMore: list.hasMore, pending, error, more };
}
