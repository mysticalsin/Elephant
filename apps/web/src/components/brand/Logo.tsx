import { cn } from '@/lib/cn';

export interface LogoProps {
  /** `auto` follows the theme (dark logo on light, white on dark); `white` is for dark surfaces. */
  tone?: 'auto' | 'white';
  className?: string;
}

/** The Mantu logo as supplied: never recoloured, stretched or rebuilt. Keep clear space equal to its height. */
export function Logo({ tone = 'auto', className }: LogoProps) {
  const size = 'h-6 w-auto';
  if (tone === 'white') {
    return (
      <img
        src="/brand/logo-white.png"
        alt="Mantu"
        width={126}
        height={24}
        className={cn(size, className)}
      />
    );
  }
  return (
    <>
      <img
        src="/brand/logo-dark.png"
        alt="Mantu"
        width={126}
        height={24}
        className={cn(size, 'dark:hidden', className)}
      />
      <img
        src="/brand/logo-white.png"
        alt="Mantu"
        width={126}
        height={24}
        className={cn(size, 'hidden dark:block', className)}
      />
    </>
  );
}

/** Mantu logo, a hairline divider and the product name. */
export function Lockup({ tone = 'auto', className }: LogoProps) {
  return (
    <span className={cn('inline-flex items-center gap-3', className)}>
      <Logo tone={tone} />
      <span
        aria-hidden="true"
        className={cn('h-5 w-px', tone === 'white' ? 'bg-white/35' : 'bg-border')}
      />
      <span
        className={cn(
          'text-lg font-medium tracking-tight',
          tone === 'white' ? 'text-white' : 'text-heading',
        )}
      >
        Vision
      </span>
    </span>
  );
}
