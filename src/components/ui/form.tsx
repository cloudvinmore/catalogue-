import * as React from 'react';
import { FieldCheck } from '@/components/ui/field-check';
import { cn } from '@/lib/utils';

/** Inputs read as inset (a faint inner shadow), hairline edge; on focus the edge turns primary with a soft halo. */
const control =
  'w-full rounded-panel border border-field bg-surface px-4 text-base text-ink md:text-[15px] shadow-[inset_0_1px_2px_color-mix(in_srgb,var(--shadow-tint)_4%,transparent)] transition-[border-color,box-shadow] duration-200 placeholder:text-muted hover:border-ink/30 focus-visible:border-primary focus-visible:shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_14%,transparent)] focus-visible:outline-none disabled:opacity-60 aria-[invalid=true]:border-danger';

export function Input({ className, ...props }: React.ComponentProps<'input'>) {
  return <input className={cn(control, 'h-11', className)} {...props} />;
}

export function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return <textarea className={cn(control, 'field-sizing-content max-h-72 min-h-20 resize-none py-2', className)} {...props} />;
}

export function Select({ className, ...props }: React.ComponentProps<'select'>) {
  return <select className={cn(control, 'h-11 pr-10', className)} {...props} />;
}

export function Label({ className, ...props }: React.ComponentProps<'label'>) {
  return <label className={cn('text-[13px] font-semibold text-ink-2', className)} {...props} />;
}

export function Checkbox({ className, label, ...props }: React.ComponentProps<'input'> & { label: React.ReactNode }) {
  return (
    <label className={cn('inline-flex cursor-pointer items-center gap-2 text-sm', className)}>
      <input type="checkbox" className="size-[18px] shrink-0 accent-[var(--primary)]" {...props} />
      <span className="min-w-0">{label}</span>
    </label>
  );
}

/**
 * Label + control + error/hint. When the child is one of our controls (Input, Select, Textarea, PasswordInput) the label is
 * tied to it (generated id + htmlFor) so screen readers and tap-the-label both work, and an error is wired the accessible
 * way: `<p id="<id>-error">` under the field, `aria-invalid` + `aria-describedby` on the control. Wrappers like a <div>
 * keep the label and message but are not changed.
 */
export function Field({
  label,
  htmlFor,
  error,
  ok,
  hint,
  className,
  children,
}: {
  label: React.ReactNode;
  htmlFor?: string;
  error?: string;
  /** Shown with a green check in place of the hint, once the value has been checked and is fine. */
  ok?: string | null;
  hint?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  const generated = React.useId();
  type ControlProps = { id?: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string };
  const only = React.Children.count(children) === 1 && React.isValidElement<ControlProps>(children) ? children : null;
  const tiesLabel = !!only && typeof only.type !== 'string';
  const id = htmlFor ?? (tiesLabel ? (only.props.id ?? generated) : undefined);
  const base = id ?? generated;
  const messageId = error ? `${base}-error` : ok ? `${base}-ok` : hint ? `${base}-hint` : undefined;
  const control =
    tiesLabel && only
      ? React.cloneElement(only, {
          ...(!htmlFor && !only.props.id ? { id } : {}),
          ...(error ? { 'aria-invalid': true } : {}),
          ...(messageId ? { 'aria-describedby': [only.props['aria-describedby'], messageId].filter(Boolean).join(' ') } : {}),
        })
      : children;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <Label htmlFor={id}>{label}</Label>
      {control}
      {error ? (
        <p id={messageId} className="text-[13px] font-medium text-danger">
          {error}
        </p>
      ) : ok ? (
        <FieldCheck id={messageId} ok={ok} />
      ) : hint ? (
        <p id={messageId} className="text-[13px] text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
