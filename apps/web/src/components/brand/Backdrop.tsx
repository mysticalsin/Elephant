import type { ReactNode } from 'react';
import waveAvif from '@/assets/brand/wave.avif';
import waveWebp from '@/assets/brand/wave.webp';
import { Capsule } from '@/components/ui/capsule';
import { cn } from '@/lib/cn';

/** The fine-line wave, hashed so the asset cache can keep it for a year. */
export function WaveImage({ className }: { className?: string }) {
  return (
    <picture>
      <source srcSet={waveAvif} type="image/avif" />
      <source srcSet={waveWebp} type="image/webp" />
      <img
        src={waveWebp}
        alt=""
        aria-hidden="true"
        width={1324}
        height={922}
        className={className}
      />
    </picture>
  );
}

/**
 * The dark Mantu surface used for sign-in, the viewer and standalone pages: dark gradient,
 * the fine-line wave at low opacity and two capsules cut by the page edges.
 * Always dark, whatever the staff theme: the `dark` class scopes the dark tokens to this subtree.
 * `vx-full-surface` marks the page so the reserved scrollbar gutter is not painted in the light page colour.
 */
export function Backdrop({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'vx-full-surface dark relative isolate flex min-h-dvh flex-col overflow-hidden bg-(image:--gradient-hero) text-foreground',
        className,
      )}
    >
      <WaveImage className="pointer-events-none absolute -right-1/4 top-1/2 -z-10 w-[140%] max-w-none -translate-y-1/2 opacity-[0.16] mix-blend-screen lg:-right-10 lg:w-[75%]" />
      <Capsule size="xl" tone="dark" className="-left-40 -top-24 -z-10 -rotate-[30deg]" />
      <Capsule
        size="lg"
        tone="purple"
        className="-bottom-16 -right-24 -z-10 -rotate-[18deg] opacity-20"
      />
      {children}
    </div>
  );
}
