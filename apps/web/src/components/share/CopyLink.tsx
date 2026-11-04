import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';

/**
 * Copies text with the Clipboard API; where that is unavailable or refused (insecure context, permissions) it
 * selects the text in `fallback` and uses the legacy copy command. Resolves false when neither worked, with the text selected.
 */
export async function copyText(
  text: string,
  fallback?: RefObject<HTMLInputElement | null>,
): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const input = fallback?.current;
    if (!input) return false;
    input.focus();
    input.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    }
  }
}

/** A copy button that says "Copied" for a moment, announced to screen readers. */
export function CopyButton({
  text,
  fallback,
  label = 'Copy link',
  variant = 'secondary',
  size,
  className,
}: {
  text: string;
  fallback?: RefObject<HTMLInputElement | null>;
  label?: string;
} & Pick<ButtonProps, 'variant' | 'size' | 'className'>) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const onClick = async () => {
    const ok = await copyText(text, fallback);
    if (!ok) {
      toast.error({
        title: 'Could not copy',
        description: 'The link is selected. Press Ctrl+C (Cmd+C on a Mac) to copy it.',
      });
      return;
    }
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <>
      <Button variant={variant} size={size} onClick={onClick} className={className}>
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        {copied ? 'Copied' : label}
      </Button>
      <span role="status" className="sr-only">
        {copied ? 'Link copied to the clipboard' : ''}
      </span>
    </>
  );
}

/** The screening link as a large, selectable field with its copy button. */
export function CopyLink({ url, className }: { url: string; className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={cn('flex flex-col gap-3 sm:flex-row', className)}>
      <label htmlFor="screening-link" className="sr-only">
        Screening link
      </label>
      <input
        id="screening-link"
        ref={input}
        readOnly
        value={url}
        onFocus={(e) => e.currentTarget.select()}
        className="h-14 min-w-0 flex-1 rounded-2xl border border-white/25 bg-white/10 px-5 text-base font-medium text-white selection:bg-yellow selection:text-ink focus-visible:outline-2 focus-visible:outline-yellow sm:text-lg"
      />
      <CopyButton
        text={url}
        fallback={input}
        size="lg"
        variant="primary"
        className="h-14 bg-yellow text-ink hover:bg-yellow hover:brightness-95"
      />
    </div>
  );
}
