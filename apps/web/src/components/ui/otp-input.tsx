import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent } from 'react';
import { cn } from '@/lib/cn';

export const OTP_LENGTH = 6;

export interface OtpInputProps {
  /** Digits by box position; an empty box is a space (`'12 4'`). Complete means `/^\d{6}$/`. */
  value: string;
  onChange: (value: string) => void;
  /** Fires once when the sixth digit is entered or pasted. */
  onComplete?: (value: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  autoFocus?: boolean;
  /** Accessible name of the group; each box is "Digit n of 6". */
  label?: string;
  describedBy?: string;
}

const digitsOf = (text: string) => text.replace(/\D/g, '').slice(0, OTP_LENGTH);

/** Six single-digit boxes: typing advances, Backspace steps back, paste and one-time-code autofill fill all six. */
export function OtpInput({
  value,
  onChange,
  onComplete,
  disabled = false,
  invalid = false,
  autoFocus = false,
  label = 'Sign-in code',
  describedBy,
}: OtpInputProps) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    if (autoFocus) refs.current[0]?.focus();
  }, [autoFocus]);

  const focusAt = (i: number) => {
    const el = refs.current[Math.min(Math.max(i, 0), OTP_LENGTH - 1)];
    el?.focus();
    el?.select();
  };

  // Writes `digits` starting at box `from`, then moves focus and reports completion.
  const write = (from: number, digits: string) => {
    if (!digits) return;
    const chars = value.padEnd(OTP_LENGTH, ' ').split('');
    for (let i = 0; i < digits.length && from + i < OTP_LENGTH; i++)
      chars[from + i] = digits[i] ?? ' ';
    const next = chars.join('').replace(/ +$/, '');
    onChange(next);
    focusAt(from + digits.length);
    if (digitsOf(next).length === OTP_LENGTH && !next.includes(' ')) onComplete?.(next);
  };

  const onKeyDown = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      e.preventDefault();
      const chars = value.padEnd(OTP_LENGTH, ' ').split('');
      if (chars[i] !== ' ') {
        chars[i] = ' ';
        onChange(chars.join('').replace(/ +$/, ''));
      } else if (i > 0) {
        chars[i - 1] = ' ';
        onChange(chars.join('').replace(/ +$/, ''));
        focusAt(i - 1);
      }
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      focusAt(i - 1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      focusAt(i + 1);
    }
  };

  const onPaste = (i: number, e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const digits = digitsOf(e.clipboardData.getData('text'));
    // A full code always replaces everything; a partial paste fills from the focused box.
    if (digits.length === OTP_LENGTH) write(0, digits);
    else write(i, digits);
  };

  return (
    <div
      role="group"
      aria-label={label}
      aria-describedby={describedBy}
      className="flex gap-2 sm:gap-3"
    >
      {Array.from({ length: OTP_LENGTH }, (_, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          value={(value[i] ?? '').trim()}
          onChange={(e) => write(i, digitsOf(e.target.value))}
          onKeyDown={(e) => onKeyDown(i, e)}
          onPaste={(e) => onPaste(i, e)}
          onFocus={(e) => e.currentTarget.select()}
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          aria-label={`Digit ${i + 1} of ${OTP_LENGTH}`}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          className={cn(
            'h-14 min-w-0 flex-1 rounded-xl border border-input bg-card text-center text-2xl font-medium tabular-nums text-foreground caret-transparent transition-[border-color,box-shadow] duration-150 focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:opacity-55 aria-[invalid=true]:border-danger sm:h-16',
          )}
        />
      ))}
    </div>
  );
}
