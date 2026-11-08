/* Built on Radix Toast (MIT). sonner injects a <style> element at runtime, which Vision's CSP forbids. */
import * as ToastPrimitive from '@radix-ui/react-toast';
import { CircleAlert, CircleCheck, X } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { cn } from '@/lib/cn';

type Tone = 'default' | 'success' | 'error';

interface ToastItem {
  id: number;
  title: string;
  description?: string;
  tone: Tone;
}

interface ToastInput {
  title: string;
  description?: string;
}

let items: readonly ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function push(tone: Tone, input: ToastInput) {
  const item: ToastItem = { id: nextId++, tone, title: input.title };
  if (input.description !== undefined) item.description = input.description;
  items = [...items, item];
  emit();
}

function dismiss(id: number) {
  items = items.filter((t) => t.id !== id);
  emit();
}

/** Shows a toast from anywhere (needs a mounted `<Toaster />`). */
export const toast = Object.assign((input: ToastInput) => push('default', input), {
  success: (input: ToastInput) => push('success', input),
  error: (input: ToastInput) => push('error', input),
});

const ICONS = { default: null, success: CircleCheck, error: CircleAlert } as const;

export function Toaster() {
  const current = useSyncExternalStore(subscribe, () => items);
  return (
    <ToastPrimitive.Provider swipeDirection="right" duration={5000} label="Notifications">
      {current.map((t) => {
        const Icon = ICONS[t.tone];
        return (
          <ToastPrimitive.Root
            key={t.id}
            defaultOpen
            onOpenChange={(open) => {
              if (!open) window.setTimeout(() => dismiss(t.id), 200);
            }}
            className="vx-toast flex items-start gap-3 rounded-2xl border border-border bg-card p-4 pr-3 text-card-foreground shadow-pop"
          >
            {Icon ? (
              <Icon
                className={cn(
                  'mt-0.5 size-5 shrink-0',
                  t.tone === 'success' ? 'text-success-text' : 'text-danger',
                )}
                aria-hidden="true"
              />
            ) : null}
            <div className="min-w-0 flex-1">
              <ToastPrimitive.Title className="text-sm font-medium">{t.title}</ToastPrimitive.Title>
              {t.description ? (
                <ToastPrimitive.Description className="mt-1 text-sm text-muted-foreground">
                  {t.description}
                </ToastPrimitive.Description>
              ) : null}
            </div>
            <ToastPrimitive.Close
              aria-label="Dismiss"
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <X className="size-4" aria-hidden="true" />
            </ToastPrimitive.Close>
          </ToastPrimitive.Root>
        );
      })}
      {/* In the page flow, under the top bar and above the outlet. A fixed bottom
          corner painted over the viewers table and the totals once that screening
          stayed on screen. F8 focuses this list, so it keeps the global focus ring
          while it holds toasts; empty, it has no height and a ring is a stray line. */}
      <ToastPrimitive.Viewport
        className={cn(
          'ml-auto flex w-full max-w-sm list-none flex-col gap-3',
          current.length > 0 ? 'mb-6' : 'outline-none',
        )}
      />
    </ToastPrimitive.Provider>
  );
}
