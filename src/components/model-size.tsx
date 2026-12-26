'use client';

import { useSyncExternalStore } from 'react';
import { Ruler } from 'lucide-react';

/**
 * Sizes read off 3D models on this visit, by product. A model is fetched only when someone opens it, so its size is known from then
 * on and not before; nothing is stored beyond the page's own memory.
 */
const sizes = new Map<string, string>();
const listeners = new Set<() => void>();

export function rememberModelSize(productId: string, label: string) {
  if (sizes.get(productId) === label) return;
  sizes.set(productId, label);
  listeners.forEach((run) => run());
}

const subscribe = (run: () => void) => {
  listeners.add(run);
  return () => void listeners.delete(run);
};

/** The model's own size once it is known; until then `children` (the "sizes not added" note, or nothing). */
export function ModelSizeOr({ productId, children }: { productId: string; children?: React.ReactNode }) {
  const size = useSyncExternalStore(subscribe, () => sizes.get(productId) ?? null, () => null);
  if (!size) return children;
  return (
    <div role="status" className="fade-in mt-5 flex items-start gap-3 rounded-card border border-line bg-tint/55 px-4 py-3 text-sm text-ink-2">
      <Ruler className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
      <p>
        <span className="font-semibold text-ink tabular-nums">{size}</span>
        <span className="block text-[13px] text-muted">Measured from the 3D model</span>
      </p>
    </div>
  );
}
