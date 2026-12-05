'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowRight, BookOpen, Check, Scale, X } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { Button } from '@/components/ui/button';
import { formatBrandLabel, type CompareTrayItem } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';

const STORAGE_KEY = 'indfurn_compare_tray';
const MAX_COMPARE = 3;

type CompareContextValue = {
  items: CompareTrayItem[];
  has: (id: string) => boolean;
  toggle: (item: CompareTrayItem) => void;
  remove: (id: string) => void;
  clear: () => void;
  syncFromServer: (idsPresent: string[]) => void;
};

const CompareContext = createContext<CompareContextValue | null>(null);

function readStorage(): CompareTrayItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is CompareTrayItem => Boolean(x && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.sku_code === 'string'))
      .slice(0, MAX_COMPARE)
      .map((x) => ({
        id: x.id,
        sku_code: x.sku_code,
        name: x.name,
        brand: x.brand,
        heroUrl: typeof x.heroUrl === 'string' ? x.heroUrl : null,
      }));
  } catch {
    return [];
  }
}

function writeStorage(items: CompareTrayItem[]) {
  if (typeof window === 'undefined') return;
  try {
    if (items.length === 0) window.sessionStorage.removeItem(STORAGE_KEY);
    else window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    /* ignore storage quota failures */
  }
}

export function CompareProvider({ enabled = true, children }: { enabled?: boolean; children: React.ReactNode }) {
  const [items, setItems] = useState<CompareTrayItem[]>([]);

  useEffect(() => {
    if (!enabled) {
      setItems([]);
      return;
    }
    setItems(readStorage());
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) setItems(readStorage());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [enabled]);

  const commit = useCallback((updater: (prev: CompareTrayItem[]) => CompareTrayItem[]) => {
    setItems((prev) => {
      const next = updater(prev).slice(0, MAX_COMPARE);
      writeStorage(next);
      return next;
    });
  }, []);

  const has = useCallback((id: string) => items.some((x) => x.id === id), [items]);

  const toggle = useCallback(
    (item: CompareTrayItem) => {
      if (items.some((x) => x.id === item.id)) {
        commit((prev) => prev.filter((x) => x.id !== item.id));
        return;
      }
      if (items.length >= MAX_COMPARE) {
        showFlash(`Compare up to ${MAX_COMPARE} products at a time. Remove one first.`);
        return;
      }
      commit((prev) => [
        ...prev,
        { id: item.id, sku_code: item.sku_code, name: item.name, brand: item.brand, heroUrl: item.heroUrl },
      ]);
    },
    [items, commit],
  );

  const remove = useCallback((id: string) => commit((prev) => prev.filter((x) => x.id !== id)), [commit]);
  const clear = useCallback(() => commit(() => []), [commit]);
  const syncFromServer = useCallback(
    (idsPresent: string[]) => {
      commit((prev) => prev.filter((x) => idsPresent.includes(x.id)));
    },
    [commit],
  );

  return (
    <CompareContext.Provider value={{ items, has, toggle, remove, clear, syncFromServer }}>
      {children}
    </CompareContext.Provider>
  );
}

export function useCompareOptional(): CompareContextValue | null {
  return useContext(CompareContext);
}

export function CompareToggle({
  item,
  variant = 'card',
  className,
}: {
  item: CompareTrayItem;
  variant?: 'card' | 'button';
  className?: string;
}) {
  const ctx = useCompareOptional();
  if (!ctx) return null;
  const active = ctx.has(item.id);

  if (variant === 'button') {
    return (
      <Button
        type="button"
        variant={active ? 'default' : 'outline'}
        onClick={() => ctx.toggle(item)}
        aria-pressed={active}
        className={className}
      >
        {active ? <Check aria-hidden /> : <Scale aria-hidden />}
        {active ? 'Comparing' : 'Compare'}
      </Button>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        ctx.toggle(item);
      }}
      aria-pressed={active}
      aria-label={active ? `Remove ${item.name} from compare` : `Add ${item.name} to compare`}
      className={cn(
        'press-sm inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold transition-colors',
        active
          ? 'border border-primary bg-primary text-on-primary shadow-contact'
          : 'glass border border-line/80 text-ink hover:border-primary/60',
        className,
      )}
    >
      {active ? <Check className="size-3" strokeWidth={2.4} aria-hidden /> : <Scale className="size-3" strokeWidth={1.8} aria-hidden />}
      <span>{active ? 'Added' : 'Compare'}</span>
    </button>
  );
}

export function FloatingCompareBar() {
  const ctx = useCompareOptional();
  const pathname = usePathname();
  if (!ctx || ctx.items.length === 0) return null;
  if (pathname === '/catalogue/compare' || pathname === '/catalogue/lookbook' || pathname.startsWith('/admin')) return null;

  const ids = ctx.items.map((i) => i.id).join(',');
  const href = `/catalogue/compare?ids=${ids}`;
  const lookbookHref = `/catalogue/lookbook?ids=${ids}`;
  return (
    <div
      role="region"
      aria-label="Product comparison tray"
      className="pointer-events-none fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 flex justify-center lg:bottom-24"
    >
      <div className="glass pointer-events-auto flex w-full max-w-xl flex-wrap items-center justify-between gap-2 rounded-panel border border-line/80 px-3 py-2 shadow-float sm:flex-nowrap">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div className="flex -space-x-2">
            {ctx.items.map((it) => (
              <span
                key={it.id}
                title={`${formatBrandLabel(it.brand)} · ${it.name}`}
                className="relative inline-flex size-8 shrink-0 overflow-hidden rounded-tag border border-surface bg-tint shadow-contact"
              >
                {it.heroUrl ? (
                  <img src={it.heroUrl} alt="" className="size-full object-cover object-[50%_80%]" />
                ) : (
                  <span className="m-auto text-[10px] font-semibold text-muted">{it.sku_code.slice(0, 2)}</span>
                )}
              </span>
            ))}
          </div>
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-ink tabular-nums">
              {ctx.items.length === 1 ? '1 picked · add 1–2 more' : `${ctx.items.length}/3 ready to compare`}
            </p>
            <p className="truncate text-[11px] text-muted">{ctx.items.map((i) => i.name).join(' vs ')}</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Link
            href={lookbookHref}
            title="Build a price-free WhatsApp Lookbook PDF from these pieces"
            className="press-sm inline-flex h-10 items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3 text-xs font-semibold text-ink transition-colors hover:border-primary hover:bg-tint"
          >
            <BookOpen className="size-3.5 text-primary" aria-hidden />
            <span className="hidden sm:inline">Lookbook PDF</span>
            <span className="sm:hidden">Lookbook</span>
          </Link>
          <Link
            href={href}
            className="press-sm inline-flex h-10 items-center gap-1.5 rounded-full bg-primary px-3.5 text-xs font-semibold text-on-primary transition-colors hover:bg-primary-hover"
          >
            <span>Compare ({ctx.items.length}/3)</span>
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
          <button
            type="button"
            onClick={ctx.clear}
            aria-label="Clear compare tray"
            title="Clear compare tray"
            className="press-sm flex size-10 items-center justify-center rounded-full text-muted transition-colors hover:bg-tint hover:text-ink"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
}
