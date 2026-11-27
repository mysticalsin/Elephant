import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { json, renderWithProviders, stubApi } from '../../../test/helpers';
import { VerifyEmail } from './VerifyEmail';

const TOKEN = 'synthetic-token';
const EMAIL = 'ada@example.invalid';

describe('viewer email step', () => {
  const pending: ((response: Response) => void)[] = [];

  afterEach(() => {
    for (const resolve of pending.splice(0)) resolve(json({ ok: true }, 202));
  });

  it('two requestSubmit calls produce one POST', async () => {
    let posts = 0;
    stubApi({
      '/api/public/meta': () =>
        json({ privacyContactEmail: 'privacy@example.invalid', authProvider: 'otp' }),
      [`/api/public/s/${TOKEN}/otp/request`]: () => {
        posts += 1;
        return new Promise<Response>((resolve) => pending.push(resolve));
      },
    });
    renderWithProviders(
      <VerifyEmail token={TOKEN} sender="Ada North" onVerified={async () => undefined} />,
    );
    const email = await screen.findByLabelText('Email address');
    await userEvent.type(email, EMAIL);
    const form = email.closest('form');
    if (!(form instanceof HTMLFormElement)) throw new Error('missing form');

    form.requestSubmit();
    form.requestSubmit();

    await waitFor(() => expect(posts).toBeGreaterThan(0));
    expect(posts).toBe(1);

    const resolve = pending[0];
    if (!resolve) throw new Error('missing request');
    resolve(json({ error: { code: 'rate_limited', message: 'Too many codes.' } }, 429));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await act(async () => {
      form.requestSubmit();
    });
    await waitFor(() => expect(posts).toBe(2));
  });
});
