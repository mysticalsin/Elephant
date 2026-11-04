import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createRoutes } from '@/router';
import { json, renderRoutes } from './helpers';

const LANDING = {
  state: 'active',
  sender: { name: 'Tony Walteur' },
  title: 'Q4 demo',
  message: null,
  itemCount: 2,
  expiresAt: null,
};

/** Walks the email and code steps with a reel that answers `reelAfterVerify` once the code was accepted. */
async function verifyWith(reelAfterVerify: () => Response) {
  let verified = false;
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path === '/api/me') return json({ error: { code: 'unauthenticated' } }, 401);
    if (path === '/api/public/meta')
      return json({ privacyContactEmail: 'p@mantu.com', authProvider: 'otp' });
    if (path === '/api/public/s/tok') return json(LANDING);
    if (path === '/api/public/s/tok/otp/request') return json({ ok: true }, 202);
    if (path === '/api/public/s/tok/otp/verify') {
      verified = true;
      return json({ ok: true });
    }
    if (path === '/api/public/s/tok/reel') {
      return verified ? reelAfterVerify() : json({ error: { code: 'unauthenticated' } }, 401);
    }
    return json({ error: { code: 'not_found' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  renderRoutes(createRoutes, ['/s/tok']);
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('Email address'), 'jane@client.com');
  await user.click(screen.getByRole('button', { name: 'Send code' }));
  await user.click(await screen.findByLabelText('Digit 1 of 6'));
  await user.keyboard('123456');
}

describe('verifying a code', () => {
  it('shows the retry card, not a silent landing page, when the playlist cannot be loaded afterwards', async () => {
    await verifyWith(() => json({ error: { code: 'internal', message: 'boom' } }, 500));
    expect(
      await screen.findByRole('heading', { name: 'We could not load this screening' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('says so on the code step when the code was accepted but the browser kept no session', async () => {
    await verifyWith(() => json({ error: { code: 'unauthenticated' } }, 401));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Your browser did not keep the sign-in'),
    );
    expect(screen.getByLabelText('Digit 1 of 6')).toBeInTheDocument();
  });
});
