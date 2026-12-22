import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/** Pill buttons. A press scales to 0.97 (0.98 on the wide lg size), never below 0.95; colours ease over 200ms. */
export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-semibold tracking-[0.005em] transition-[background-color,border-color,color,box-shadow,scale] duration-200 ease-[var(--ease-out)] active:duration-[90ms] disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-primary text-on-primary hover:bg-primary-hover',
        outline: 'border border-line bg-surface text-ink hover:bg-tint',
        ghost: 'text-ink-2 hover:bg-tint hover:text-ink',
        destructive: 'bg-danger text-on-primary hover:bg-danger/90',
        link: 'rounded-field text-primary underline underline-offset-4 hover:text-primary-hover',
      },
      size: {
        sm: 'h-9 px-4 text-[13px] icon-strong active:scale-[0.97]',
        default: 'h-11 px-5 icon-strong active:scale-[0.97]',
        lg: 'h-12 px-7 text-[15px] icon-strong active:scale-[0.98]',
        icon: 'size-11 active:scale-[0.97]',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export interface ButtonProps extends React.ComponentProps<'button'>, VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, type = 'button', ...props }: ButtonProps) {
  return <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
