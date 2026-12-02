import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/** Pill buttons. A press scales to 0.98 (tactile, never below 0.95); colours ease over 200ms. */
export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-semibold tracking-[0.005em] transition-[background-color,border-color,color,box-shadow,transform] duration-200 ease-[var(--ease-out)] active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-primary text-on-primary hover:bg-primary-hover',
        dark: 'bg-primary text-on-primary hover:bg-primary-hover',
        outline: 'border border-line bg-surface text-ink hover:bg-tint',
        ghost: 'text-ink-2 hover:bg-tint hover:text-ink',
        destructive: 'bg-danger text-on-primary hover:bg-danger/90',
        link: 'rounded-md text-primary underline underline-offset-4 hover:text-primary-hover',
      },
      size: {
        sm: 'h-9 px-4 text-[13px]',
        default: 'h-11 px-5',
        lg: 'h-12 px-7 text-[15px]',
        icon: 'size-11',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export interface ButtonProps extends React.ComponentProps<'button'>, VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, type = 'button', ...props }: ButtonProps) {
  return <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
