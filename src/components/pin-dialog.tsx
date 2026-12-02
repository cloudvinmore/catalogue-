'use client';

import { useId } from 'react';

export { Sheet as PinDialog } from '@/components/sheet';

/** Four digits, masked (the customer may be looking). */
export function PinField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-semibold text-ink-2">
        {label}
      </label>
      <input
        id={id}
        name="pin"
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={4}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 4))}
        className="h-12 w-full rounded-xl border border-field bg-paper text-center text-xl font-semibold tracking-[0.6em] text-ink tabular-nums focus-visible:border-primary focus-visible:shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_14%,transparent)] focus-visible:outline-none"
      />
    </div>
  );
}
