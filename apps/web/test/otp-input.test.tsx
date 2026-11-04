import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { OtpInput } from '@/components/ui/otp-input';

function Harness({ onComplete }: { onComplete?: (v: string) => void }) {
  const [value, setValue] = useState('');
  return (
    <>
      <OtpInput
        value={value}
        onChange={setValue}
        {...(onComplete ? { onComplete } : {})}
        autoFocus
      />
      <output data-testid="value">{value}</output>
    </>
  );
}

const box = (n: number) => screen.getByLabelText(`Digit ${n} of 6`);

describe('<OtpInput>', () => {
  it('has six labelled boxes in a group', () => {
    render(<Harness />);
    expect(screen.getByRole('group', { name: 'Sign-in code' })).toBeInTheDocument();
    for (let n = 1; n <= 6; n++) expect(box(n)).toBeInTheDocument();
    expect(box(1)).toHaveFocus();
  });

  it('advances as digits are typed and completes on the sixth', async () => {
    const onComplete = vi.fn();
    render(<Harness onComplete={onComplete} />);
    await userEvent.keyboard('123456');
    expect(screen.getByTestId('value')).toHaveTextContent('123456');
    expect(onComplete).toHaveBeenCalledExactlyOnceWith('123456');
    expect(box(6)).toHaveFocus();
  });

  it('ignores anything that is not a digit', async () => {
    render(<Harness />);
    await userEvent.keyboard('1a2-3');
    expect(screen.getByTestId('value')).toHaveTextContent('123');
  });

  it('fills all six boxes from a pasted code, spaces and dashes included', async () => {
    const onComplete = vi.fn();
    render(<Harness onComplete={onComplete} />);
    await userEvent.paste('482 915');
    expect(screen.getByTestId('value')).toHaveTextContent('482915');
    expect(onComplete).toHaveBeenCalledExactlyOnceWith('482915');
  });

  it('fills a partial paste from the focused box without completing', async () => {
    const onComplete = vi.fn();
    render(<Harness onComplete={onComplete} />);
    await userEvent.paste('48');
    expect(screen.getByTestId('value')).toHaveTextContent('48');
    expect(box(3)).toHaveFocus();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('accepts a whole code written into the first box (one-time-code autofill)', async () => {
    const onComplete = vi.fn();
    render(<Harness onComplete={onComplete} />);
    await userEvent.type(box(1), '654321', { skipClick: true, initialSelectionStart: 0 });
    expect(screen.getByTestId('value')).toHaveTextContent('654321');
  });

  it('Backspace clears the current box, then steps back', async () => {
    render(<Harness />);
    await userEvent.keyboard('123');
    expect(box(4)).toHaveFocus();
    await userEvent.keyboard('{Backspace}');
    expect(screen.getByTestId('value')).toHaveTextContent('12');
    expect(box(3)).toHaveFocus();
  });

  it('moves between boxes with the arrow keys', async () => {
    render(<Harness />);
    await userEvent.keyboard('12');
    await userEvent.keyboard('{ArrowLeft}');
    expect(box(2)).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(box(3)).toHaveFocus();
  });

  it('disables every box while disabled', () => {
    render(<OtpInput value="" onChange={() => {}} disabled />);
    for (let n = 1; n <= 6; n++) expect(box(n)).toBeDisabled();
  });

  it('marks the boxes invalid', () => {
    render(<OtpInput value="" onChange={() => {}} invalid />);
    expect(box(1)).toHaveAttribute('aria-invalid', 'true');
  });
});
