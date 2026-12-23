'use client';

import { TRAY } from '@/components/ui/pill-styles';
import { CARD_QR_STYLE_OPTIONS, type CardQrStyle } from '@/lib/qr/card-qr';
import { cn } from '@/lib/utils';

/**
 * Shared QR style selector (`With company logo` | `No logo · Cleaner & larger dots`) used everywhere Staff ID cards or
 * verification QRs are previewed, printed, or exported. Both options encode the exact same permanent `/I/<TOKEN>` URL.
 */
export function QrStylePicker({
  value,
  onChange,
  disabled = false,
  compact = false,
  className,
}: {
  value: CardQrStyle;
  onChange: (style: CardQrStyle) => void;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
}) {
  const selected = CARD_QR_STYLE_OPTIONS.find((opt) => opt.value === value) ?? CARD_QR_STYLE_OPTIONS[0];

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <span className={cn('font-semibold text-ink-2', compact ? 'text-xs' : 'text-[13px]')}>QR style</span>
      <div
        role="radiogroup"
        aria-label="QR style"
        className={cn(
          compact ? 'inline-flex self-start' : 'grid grid-cols-1 gap-1 sm:inline-flex sm:self-start',
          TRAY,
        )}
      >
        {CARD_QR_STYLE_OPTIONS.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => onChange(opt.value)}
              className={cn(
                'press hit-44 rounded-full font-semibold whitespace-nowrap transition-colors',
                compact ? 'h-8 px-3 text-xs' : 'h-9 px-3.5 text-sm',
                active
                  ? 'bg-surface text-ink shadow-sm ring-1 ring-line-strong/70'
                  : 'text-ink-2 hover:text-ink',
                disabled && 'cursor-not-allowed opacity-60',
              )}
            >
              {compact ? opt.shortLabel : opt.label}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-muted">{selected.detail} · Same permanent QR URL.</p>
    </div>
  );
}
