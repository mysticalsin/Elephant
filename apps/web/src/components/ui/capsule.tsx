import { cva, type VariantProps } from 'class-variance-authority';
import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

/**
 * The Mantu capsule: a fully rounded shape used as a decorative corner element.
 * Keep opacity at or below 30 %, never place one behind text, and never on the light app background.
 */
const capsuleVariants = cva('pointer-events-none absolute rounded-full', {
  variants: {
    tone: {
      purple: 'bg-linear-to-br from-purple-bright to-purple',
      dark: 'bg-linear-to-br from-purple to-purple-dark',
      yellow: 'bg-yellow',
    },
    size: {
      md: 'h-28 w-72',
      lg: 'h-40 w-[26rem]',
      xl: 'h-56 w-[36rem]',
    },
  },
  defaultVariants: { tone: 'purple', size: 'lg' },
});

export interface CapsuleProps
  extends HTMLAttributes<HTMLDivElement>, VariantProps<typeof capsuleVariants> {}

export function Capsule({ className, tone, size, ...props }: CapsuleProps) {
  return (
    <div
      aria-hidden="true"
      className={cn(capsuleVariants({ tone, size }), 'opacity-25', className)}
      {...props}
    />
  );
}
