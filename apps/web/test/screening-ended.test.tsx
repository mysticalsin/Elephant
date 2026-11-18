import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CONSENT_POLICY_VERSION } from '@vision/core';
import { describe, expect, it, vi } from 'vitest';
import { ScreeningEnded } from '@/routes/viewer/ScreeningEnded';
import { json, renderWithProviders } from './helpers';

describe('ended screening', () => {
  it('offers a withdrawal that uses the post-end consent path', async () => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input).split('?')[0] ?? '';
        const body = init?.body ? (JSON.parse(String(init.body)) as unknown) : null;
        calls.push({ method: init?.method ?? 'GET', path, body });
        if (path.endsWith('/consent')) {
          return json({ analytics: false, policyVersion: CONSENT_POLICY_VERSION });
        }
        return json({ error: { code: 'not_found', message: 'Not found' } }, 404);
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<ScreeningEnded token="synthetic-ended-token" />);
    await user.click(screen.getByRole('button', { name: 'Withdraw' }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        method: 'POST',
        path: '/api/public/s/synthetic-ended-token/consent',
        body: { analytics: false, policyVersion: CONSENT_POLICY_VERSION },
      }),
    );
  });
});
