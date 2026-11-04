import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

/** Placeholder block for loading content. Decorative; announce loading with an aria-live region nearby. */
export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div aria-hidden="true" className={cn('vx-skeleton rounded-xl', className)} {...props} />;
}
