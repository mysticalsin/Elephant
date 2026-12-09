import type { ReactNode } from 'react';
import waveAvif from '@/assets/brand/wave.avif';
import waveWebp from '@/assets/brand/wave.webp';
import { Capsule } from '@/components/ui/capsule';
import { cn } from '@/lib/cn';

/** The fine-line architectural wave, hashed so the asset cache can keep it for a year. */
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
 * The dark Averse (#16232A) enterprise surface used for sign-in, the viewer and standalone pages:
 * deep Averse gradient, subtle vertical hairline motif, low-opacity architectural wave,
 * and muted slate depth capsules.
 * Always dark, whatever the staff theme: the `dark` class scopes the dark tokens to this subtree.
 * `vx-full-surface` marks the page so the reserved scrollbar gutter is painted in Averse rather than Bruine.
 */
export function Backdrop({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'vx-full-surface dark relative isolate flex min-h-dvh flex-col overflow-hidden bg-(image:--gradient-hero) text-foreground',
        className,
      )}
    >
      {/* Subtle vertical hairline motif echoing the Elephant three-stroke mark */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-12 -z-10 hidden w-px bg-white/[0.06] lg:block"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-20 -z-10 hidden w-px bg-white/[0.04] lg:block"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-16 -z-10 hidden w-px bg-pousse/[0.08] lg:block"
      />
      <WaveImage className="pointer-events-none absolute -right-1/4 top-1/2 -z-10 w-[140%] max-w-none -translate-y-1/2 opacity-[0.09] mix-blend-screen lg:-right-10 lg:w-[75%]" />
      <Capsule size="xl" tone="dark" className="-left-40 -top-24 -z-10 -rotate-[30deg] opacity-30" />
      <Capsule
        size="lg"
        tone="dark"
        className="-bottom-16 -right-24 -z-10 -rotate-[18deg] opacity-25"
      />
      {children}
    </div>
  );
}
