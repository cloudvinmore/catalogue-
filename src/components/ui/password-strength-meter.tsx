'use client';

import { evaluatePasswordStrength } from '@/lib/auth/password-strength';
import { cn } from '@/lib/utils';

type Props = {
  value: string;
  minLength?: 8 | 10;
  /** Suppresses the non-common missing-rule hint when a sibling Field error already states it. */
  hideWeakHint?: boolean;
  /** Suppresses any hint line (including common-password tip) when a sibling server error is already displayed. */
  hideHint?: boolean;
  id?: string;
  className?: string;
};

/**
 * Calm, 1-line password strength bar that appears quietly only once typing begins.
 * Uses DESIGN.md semantic tokens (danger / gold / ok) with no animation on keystrokes.
 */
export function PasswordStrengthMeter({ value, minLength = 8, hideWeakHint = false, hideHint = false, id, className }: Props) {
  if (value.length === 0) return null;

  const { level, label, hint, isCommon } = evaluatePasswordStrength(value, minLength);
  if (level === 'empty') return null;

  const filled = level === 'strong' ? 3 : level === 'fair' ? 2 : 1;
  const barTone = level === 'strong' ? 'bg-ok' : level === 'fair' ? 'bg-gold' : 'bg-danger';
  const labelTone = level === 'strong' ? 'text-ok' : level === 'fair' ? 'text-gold-ink' : 'text-danger';
  const showTip = Boolean(hint) && !hideHint && (isCommon || !hideWeakHint);

  return (
    <div id={id} aria-live="polite" className={cn('mt-1.5 flex flex-col gap-1', className)}>
      <div className="flex items-center gap-2.5">
        <div aria-hidden className="grid flex-1 grid-cols-3 gap-1.5">
          {[0, 1, 2].map((idx) => (
            <span
              key={idx}
              className={cn('h-1 rounded-full transition-colors duration-200', idx < filled ? barTone : 'bg-line')}
            />
          ))}
        </div>
        <span className={cn('shrink-0 text-[12px] leading-none font-semibold', labelTone)}>{label}</span>
      </div>
      {showTip ? (
        <p className={cn('text-[12px] leading-snug text-pretty', isCommon ? 'font-medium text-danger' : 'text-muted')}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}
