import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRoutes } from '@/router';
import { json, renderRoutes, stubApi } from '../../test/helpers';

const EMAIL = 'ada@example.invalid';

describe('staff email sign-in', () => {
  const pending: ((response: Response) => void)[] = [];

  afterEach(() => {
    for (const resolve of pending.splice(0)) resolve(json({ ok: true }, 202));
  });

  it('two requestSubmit calls produce one POST', async () => {
    let posts = 0;
    stubApi({
      '/api/me': () => json({ error: { code: 'unauthenticated' } }, 401),
      '/api/public/meta': () =>
        json({ privacyContactEmail: 'privacy@example.invalid', authProvider: 'otp' }),
      '/api/auth/otp/request': () => {
        posts += 1;
        return new Promise<Response>((resolve) => pending.push(resolve));
      },
    });
    renderRoutes(createRoutes, ['/sign-in']);
    const email = await screen.findByLabelText('Work email');
    await userEvent.type(email, EMAIL);
    const form = email.closest('form');
    if (!(form instanceof HTMLFormElement)) throw new Error('missing form');

    form.requestSubmit();
    form.requestSubmit();

    await waitFor(() => expect(posts).toBeGreaterThan(0));
    expect(posts).toBe(1);

    const resolve = pending[0];
    if (!resolve) throw new Error('missing request');
    resolve(json({ error: { code: 'rate_limited', message: 'Too many requests.' } }, 429));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await act(async () => {
      form.requestSubmit();
    });
    await waitFor(() => expect(posts).toBe(2));
  });
});
