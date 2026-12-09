/* Pattern adapted from shadcn/ui (MIT, Copyright (c) 2023 shadcn) over Radix Dialog, restyled for Vision. */
import * as SheetPrimitive from '@radix-ui/react-dialog';
import { cva, type VariantProps } from 'class-variance-authority';
import { X } from 'lucide-react';
import { forwardRef, type ComponentPropsWithoutRef } from 'react';
import { cn } from '@/lib/cn';
import { DialogDescription, DialogOverlay, DialogTitle } from './dialog';

export const Sheet = SheetPrimitive.Root;
export const SheetTrigger = SheetPrimitive.Trigger;
export const SheetClose = SheetPrimitive.Close;
export const SheetTitle = DialogTitle;
export const SheetDescription = DialogDescription;

const sheetVariants = cva(
  'fixed inset-y-0 z-50 flex h-full w-[min(20rem,calc(100%-3rem))] flex-col bg-card text-card-foreground shadow-pop',
  {
    variants: {
      side: {
        left: 'vx-sheet-left left-0 border-r border-border',
        right: 'vx-sheet-right right-0 border-l border-border',
      },
    },
    defaultVariants: { side: 'left' },
  },
);

export const SheetContent = forwardRef<
  HTMLDivElement,
  ComponentPropsWithoutRef<typeof SheetPrimitive.Content> & VariantProps<typeof sheetVariants>
>(function SheetContent({ side, className, children, ...props }, ref) {
  return (
    <SheetPrimitive.Portal>
      <DialogOverlay />
      <SheetPrimitive.Content
        ref={ref}
        className={cn(sheetVariants({ side }), className)}
        {...props}
      >
        {children}
        <SheetPrimitive.Close
          aria-label="Close"
          className="studio-press absolute right-3 top-3 inline-flex size-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="size-4" aria-hidden="true" />
        </SheetPrimitive.Close>
      </SheetPrimitive.Content>
    </SheetPrimitive.Portal>
  );
});
