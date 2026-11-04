/* Pattern adapted from shadcn/ui (MIT, Copyright (c) 2023 shadcn) over Radix Avatar, restyled for Vision. */
import * as AvatarPrimitive from '@radix-ui/react-avatar';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/cn';

const avatarVariants = cva(
  'relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full bg-purple-dark font-medium text-white',
  {
    variants: { size: { sm: 'size-8 text-xs', md: 'size-10 text-sm', lg: 'size-14 text-lg' } },
    defaultVariants: { size: 'md' },
  },
);

export interface AvatarProps extends VariantProps<typeof avatarVariants> {
  initials: string;
  src?: string;
  className?: string;
}

/** Decorative: the surrounding control carries the accessible name. */
export function Avatar({ initials, src, size, className }: AvatarProps) {
  return (
    <AvatarPrimitive.Root className={cn(avatarVariants({ size }), className)} aria-hidden="true">
      {src ? <AvatarPrimitive.Image src={src} alt="" className="size-full object-cover" /> : null}
      <AvatarPrimitive.Fallback className="tabular-nums">{initials}</AvatarPrimitive.Fallback>
    </AvatarPrimitive.Root>
  );
}
