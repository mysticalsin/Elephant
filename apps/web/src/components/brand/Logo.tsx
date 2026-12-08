import { cn } from '@/lib/cn';

export interface LogoProps {
  /** `auto` follows the theme (Averse on light, Pousse on dark); `white` is for dark Averse surfaces. */
  tone?: 'auto' | 'white';
  className?: string;
  /** When paired with the wordmark inside `<Lockup>`, mark the symbol decorative so screen readers announce the brand once. */
  decorative?: boolean;
}

/**
 * The Elephant geometric mark ("trois traits et un point"):
 * three vertical rounded strokes of distinct heights (three founders, three offers)
 * plus one detached circular dot in Éclaircie (#FF9A62) representing human expertise.
 */
export function Logo({ tone = 'auto', className, decorative = false }: LogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      width={28}
      height={28}
      fill="none"
      data-brand-mark="elephant"
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : 'Elephant'}
      aria-hidden={decorative ? true : undefined}
      className={cn(
        'el-mark size-7 shrink-0',
        tone === 'white' ? 'text-white' : 'text-averse dark:text-pousse',
        className,
      )}
    >
      <rect x="6" y="10" width="4" height="17" rx="2" fill="currentColor" data-stroke="1" />
      <rect x="14" y="5" width="4" height="22" rx="2" fill="currentColor" data-stroke="2" />
      <rect x="22" y="16" width="4" height="11" rx="2" fill="currentColor" data-stroke="3" />
      <circle
        cx="24"
        cy="9.5"
        r="2.6"
        fill="#FF9A62"
        className="el-mark-dot"
        data-dot="eclaircie"
      />
    </svg>
  );
}

/** Elephant Enterprise lockup: geometric mark + lowercase `elephant` wordmark + mono `enterprise` descriptor. */
export function Lockup({ tone = 'auto', className }: LogoProps) {
  return (
    <span
      data-brand-lockup="elephant-enterprise"
      className={cn('el-lockup inline-flex items-center gap-2.5 select-none', className)}
    >
      <Logo tone={tone} decorative />
      <span className="flex flex-col leading-none">
        <span
          className={cn(
            'font-display text-[1.25rem] font-bold lowercase leading-none tracking-tight',
            tone === 'white' ? 'text-white' : 'text-averse dark:text-white',
          )}
        >
          elephant
        </span>
        <span
          className={cn(
            'mt-0.5 font-mono text-[10px] font-medium uppercase leading-none tracking-[0.18em]',
            tone === 'white' ? 'text-pousse' : 'text-ardoise dark:text-pousse',
          )}
        >
          enterprise
        </span>
      </span>
    </span>
  );
}
