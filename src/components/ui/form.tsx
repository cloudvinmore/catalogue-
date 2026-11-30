import * as React from 'react';
import { cn } from '@/lib/utils';

const control =
  'w-full rounded-lg border border-line-strong bg-surface px-3.5 text-[15px] text-ink placeholder:text-muted/70 focus-visible:border-ink focus-visible:outline-2 focus-visible:outline-ink disabled:opacity-60 aria-[invalid=true]:border-danger';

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
  return <label className={cn('text-sm font-medium text-ink', className)} {...props} />;
}

export function Checkbox({ className, label, ...props }: React.ComponentProps<'input'> & { label: React.ReactNode }) {
  return (
    <label className={cn('inline-flex cursor-pointer items-center gap-2 text-sm', className)}>
      <input type="checkbox" className="size-4 accent-[var(--ink)]" {...props} />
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
