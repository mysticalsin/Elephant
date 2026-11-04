import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AliasEditor } from './AliasEditor';

function Harness({ onSubmit }: { onSubmit?: () => void }) {
  const [aliases, setAliases] = useState<string[]>([]);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit?.();
      }}
    >
      <AliasEditor aliases={aliases} onChange={setAliases} />
    </form>
  );
}

describe('AliasEditor', () => {
  it('adds an alias with Enter without submitting the form, and removes it again', async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<Harness onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText(/Aliases/), 'ACME GmbH{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('list', { name: 'Aliases' })).toHaveTextContent('ACME GmbH');
    expect(screen.getByText('(1 of 20)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove alias ACME GmbH' }));
    expect(screen.queryByRole('list', { name: 'Aliases' })).toBeNull();
  });

  it('says why a duplicate is refused', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByLabelText(/Aliases/);
    await user.type(input, 'Acme{Enter}');
    await user.type(input, 'acme{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('already on the list');
  });

  it('stops at 20 aliases', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByLabelText(/Aliases/);
    for (let i = 0; i < 20; i += 1) await user.type(input, `name ${i}{Enter}`);
    expect(screen.getByText('(20 of 20)')).toBeInTheDocument();
    expect(input).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add alias' })).toBeDisabled();
  });
});
