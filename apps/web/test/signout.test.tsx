import { QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { useSignOut } from '@/lib/auth';
import { createQueryClient, ME_KEY } from '@/lib/query';
import { MEMBER, json, stubApi } from './helpers';

function setup() {
  const client = createQueryClient();
  client.setQueryData(ME_KEY, MEMBER);
  client.setQueryData(['library'], { items: [1] });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, ...renderHook(() => useSignOut(), { wrapper }) };
}

describe('useSignOut()', () => {
  it('forgets the user and every cached answer once the server confirms', async () => {
    stubApi({ '/api/auth/signout': () => json({ ok: true }) });
    const { client, result } = setup();
    result.current.mutate();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(ME_KEY)).toBeNull();
    expect(client.getQueryData(['library'])).toBeUndefined();
  });

  it('keeps the user and the cache when sign-out fails, because the session is still valid', async () => {
    stubApi({ '/api/auth/signout': () => json({ error: { code: 'internal' } }, 500) });
    const { client, result } = setup();
    result.current.mutate();
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(client.getQueryData(ME_KEY)).toEqual(MEMBER);
    expect(client.getQueryData(['library'])).toEqual({ items: [1] });
  });

  it('keeps the user when the network is down', async () => {
    stubApi({ '/api/auth/signout': () => Promise.reject(new TypeError('offline')) });
    const { client, result } = setup();
    result.current.mutate();
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(client.getQueryData(ME_KEY)).toEqual(MEMBER);
  });

  it('treats a 401 as signed out already', async () => {
    stubApi({ '/api/auth/signout': () => json({ error: { code: 'unauthenticated' } }, 401) });
    const { client, result } = setup();
    result.current.mutate();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(ME_KEY)).toBeNull();
  });
});
