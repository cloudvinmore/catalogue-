'use client';

import { useEffect, useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { cn } from '@/lib/utils';

type ThemePref = 'system' | 'light' | 'dark';
const STORAGE_KEY = 'indfurn-theme';
const ORDER: ThemePref[] = ['system', 'light', 'dark'];
const LABEL: Record<ThemePref, string> = { system: 'System', light: 'Light', dark: 'Dark' };

function applyTheme(pref: ThemePref) {
  const dark = pref === 'dark' || (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
}

/**
 * Cycles theme preference (System -> Light -> Dark), persists to localStorage,
 * and listens to OS prefers-color-scheme changes when in System mode.
 */
export function ThemeToggle({ variant = 'icon', className }: { variant?: 'icon' | 'row'; className?: string }) {
  const [pref, setPref] = useState<ThemePref>('system');
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    const initial: ThemePref = saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system';
    setPref(initial);
    setMounted(true);
    applyTheme(initial);

    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onMedia = () => {
      const current = (localStorage.getItem(STORAGE_KEY) as ThemePref | null) || 'system';
      if (current === 'system') applyTheme('system');
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        const next: ThemePref = e.newValue === 'light' || e.newValue === 'dark' ? e.newValue : 'system';
        setPref(next);
        applyTheme(next);
      }
    };
    const onCustom = (e: Event) => {
      const next = (e as CustomEvent<ThemePref>).detail;
      if (next) setPref(next);
    };
    mq.addEventListener('change', onMedia);
    window.addEventListener('storage', onStorage);
    window.addEventListener('indfurn-theme-change', onCustom);
    return () => {
      mq.removeEventListener('change', onMedia);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('indfurn-theme-change', onCustom);
    };
  }, []);

  function cycle() {
    const next = ORDER[(ORDER.indexOf(pref) + 1) % ORDER.length];
    setPref(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* private browsing fallback */
    }
    applyTheme(next);
    window.dispatchEvent(new CustomEvent('indfurn-theme-change', { detail: next }));
  }

  const active = mounted ? pref : 'system';
  const Icon = active === 'light' ? Sun : active === 'dark' ? Moon : Monitor;

  if (variant === 'row') {
    return (
      <button
        type="button"
        onClick={cycle}
        aria-label={`Appearance: ${LABEL[active]}. Switch theme`}
        className={cn(
          'flex min-h-11 w-full items-center justify-between gap-2.5 rounded-xl px-3 text-sm font-medium text-ink transition-colors hover:bg-tint/70',
          className,
        )}
      >
        <span className="flex items-center gap-2.5">
          <Icon className="size-4 text-muted" /> Appearance
        </span>
        <span className="rounded-full border border-line bg-tint px-2.5 py-0.5 text-xs font-medium text-ink-2">{LABEL[active]}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={cycle}
      aria-label={`Appearance: ${LABEL[active]}. Switch theme`}
      title={`Theme: ${LABEL[active]}`}
      className={cn(
        'flex size-11 items-center justify-center rounded-full text-ink transition-colors hover:bg-tint',
        className,
      )}
    >
      <Icon className="size-[18px]" strokeWidth={1.6} />
    </button>
  );
}
