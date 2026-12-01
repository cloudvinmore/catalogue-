import * as React from 'react';
import { cn } from '@/lib/utils';

/** Inputs read as inset (a faint inner shadow), hairline edge; on focus the edge turns primary with a soft halo. */
const control =
  'w-full rounded-xl border border-line-strong bg-surface px-4 text-[15px] text-ink shadow-[inset_0_1px_2px_color-mix(in_srgb,var(--ink)_4%,transparent)] transition-[border-color,box-shadow] duration-200 placeholder:text-muted/70 hover:border-ink/30 focus-visible:border-primary focus-visible:shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_14%,transparent)] focus-visible:outline-none disabled:opacity-60 aria-[invalid=true]:border-danger';

export function Input({ className, ...props }: React.ComponentProps<'input'>) {
  return <input className={cn(control, 'h-11', className)} {...props} />;
}

export function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return <textarea className={cn(control, 'min-h-20 py-2', className)} {...props} />;
}

export function Select({ className, ...props }: React.ComponentProps<'select'>) {
  return <select className={cn(control, 'h-11 pr-8', className)} {...props} />;
}

export function Label({ className, ...props }: React.ComponentProps<'label'>) {
  return <label className={cn('text-[13px] font-semibold text-ink-2', className)} {...props} />;
}

export function Checkbox({ className, label, ...props }: React.ComponentProps<'input'> & { label: React.ReactNode }) {
  return (
    <label className={cn('inline-flex cursor-pointer items-center gap-2 text-sm', className)}>
      <input type="checkbox" className="size-[18px] accent-[var(--primary)]" {...props} />
      <span>{label}</span>
    </label>
  );
}

/**
 * Label + control + error/hint. When the child is one of our controls (Input, Select, Textarea) the label is tied to it
 * (generated id + htmlFor) so screen readers and tap-the-label both work; wrappers like a <div> are left alone.
 */
export function Field({
  label,
  htmlFor,
  error,
  hint,
  className,
  children,
}: {
  label: React.ReactNode;
  htmlFor?: string;
  error?: string;
  hint?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  const generated = React.useId();
  const only = React.Children.count(children) === 1 && React.isValidElement<{ id?: string }>(children) ? children : null;
  const tiesLabel = !!only && typeof only.type !== 'string';
  const id = htmlFor ?? (tiesLabel ? (only.props.id ?? generated) : undefined);
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <Label htmlFor={id}>{label}</Label>
      {tiesLabel && only && !htmlFor && !only.props.id ? React.cloneElement(only, { id }) : children}
      {error ? <p className="text-xs text-danger">{error}</p> : hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </div>
  );
}
