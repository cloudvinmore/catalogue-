'use client';

import { useRef, useState } from 'react';
import { Minus, Plus, Trash2 } from 'lucide-react';
import { clampQty } from '@/components/dealer/use-cart';
import { settle } from '@/components/motion/settle';
import { MAX_ENQUIRY_QTY } from '@/lib/dealer/enquiry-storage';

/**
 * − number +, 44px each. The number can also be typed, for a bulk order. With `onRemove`, the minus becomes a bin at one.
 */
export function QtyStepper({
  qty,
  max,
  name,
  onChange,
  onRemove,
  plusRef,
}: {
  qty: number;
  max?: number;
  name: string;
  onChange: (qty: number) => void;
  onRemove?: () => void;
  plusRef?: React.Ref<HTMLButtonElement>;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const removes = qty <= 1 && onRemove !== undefined;
  const upper = max != null ? Math.min(MAX_ENQUIRY_QTY, Math.max(1, max)) : MAX_ENQUIRY_QTY;
  const bound = (n: number) => Math.min(upper, clampQty(n));

  const step = (d: 1 | -1) => {
    onChange(bound(qty + d));
    settle(field.current, d > 0 ? 'up' : 'down');
  };
  // An emptied or zero box keeps the old quantity.
  const commit = () => {
    if (typed !== null && Number(typed) > 0) onChange(bound(Number(typed)));
    setTyped(null);
  };
  const button = 'press-sm grid size-11 shrink-0 place-items-center rounded-full hover:bg-tint disabled:opacity-40 disabled:hover:bg-transparent';

  return (
    <div role="group" aria-label={`Quantity of ${name}`} className="inline-flex shrink-0 items-center rounded-full border border-line-strong bg-surface">
      <button type="button" aria-label={removes ? `Remove ${name} from cart` : 'One less'} disabled={qty <= 1 && !removes} onClick={() => (removes ? onRemove() : step(-1))} className={button}>
        {removes ? <Trash2 className="size-4" aria-hidden /> : <Minus className="size-4" aria-hidden />}
      </button>
      <input
        ref={field}
        name="quantity"
        inputMode="numeric"
        autoComplete="off"
        aria-label={`Quantity of ${name}`}
        value={typed ?? String(qty)}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setTyped(e.target.value.replace(/\D/g, '').slice(0, 3))}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        className="h-11 w-12 rounded-tag bg-transparent text-center text-base font-bold tabular-nums"
      />
      <button ref={plusRef} type="button" aria-label="One more" disabled={qty >= upper} onClick={() => step(1)} className={button}>
        <Plus className="size-4" aria-hidden />
      </button>
    </div>
  );
}
