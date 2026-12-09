/* Pattern adapted from shadcn/ui (MIT, Copyright (c) 2023 shadcn), restyled for Elephant Studio. */
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { Loader2 } from 'lucide-react';
import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

/**
 * Rule 2 (Press / Active feedback):
 * - Standard buttons scale to 0.97 on :active over 150ms cubic-bezier(0.22, 1, 0.36, 1).
 * - Larger buttons (size="lg") scale to 0.96 on :active for proportionate tactile weight.
 * - Release is immediate and physical using GPU transform only (Rule 6).
 */
export const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] font-medium transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-luxury will-change-transform focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-3.5 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary:
          'bg-primary text-primary-foreground shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)] hover:bg-primary-hover',
        secondary:
          'border border-border-strong bg-card text-foreground shadow-[0_1px_2px_rgba(28,25,20,0.05)] hover:bg-surface-subtle',
        ghost: 'text-muted-foreground hover:bg-surface-subtle hover:text-foreground',
        danger: 'bg-danger text-danger-foreground shadow-xs hover:brightness-95',
      },
      size: {
        sm: 'h-7 px-2.5 text-xs',
        md: 'h-8 px-3 text-[12.5px]',
        lg: 'h-9 px-4 text-[13.5px] active:scale-[0.96]',
        icon: 'size-8 [&_svg]:size-4',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /** Shows a spinner and blocks clicks while keeping the label (no layout jump). */
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, asChild = false, loading = false, disabled, children, ...props },
  ref,
) {
  if (asChild) {
    return (
      <Slot ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...props}>
        {children}
      </Slot>
    );
  }
  return (
    <button
      ref={ref}
      type="button"
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
      {children}
    </button>
  );
});
