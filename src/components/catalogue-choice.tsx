'use client';

import { SESSION_BRAND_LABEL, SESSION_BRANDS, type SessionBrand } from '@/lib/customer-shared';
import { cn } from '@/lib/utils';

/** The four catalogues a customer can be shown, one chosen. What is chosen stays locked while they are attended. */
export function CatalogueChoice({ value, onChange, disabled }: { value: SessionBrand; onChange: (brand: SessionBrand) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label="Catalogue to present" className="grid grid-cols-2 gap-2">
      {SESSION_BRANDS.map((b) => (
        <button
          key={b}
          type="button"
          role="radio"
          aria-checked={value === b}
          disabled={disabled}
          onClick={() => onChange(b)}
          className={cn(
            'press-sm min-h-11 rounded-full border px-3 text-sm font-semibold transition-colors',
            value === b ? 'border-primary bg-primary/[0.07] text-ink ring-1 ring-primary ring-inset' : 'border-line-strong bg-surface text-ink hover:border-primary/50 hover:bg-tint/40',
          )}
        >
          {SESSION_BRAND_LABEL[b]}
        </button>
      ))}
    </div>
  );
}
