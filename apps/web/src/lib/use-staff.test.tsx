import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import { useStaff } from './portal';

const api = vi.hoisted(() => vi.fn());
vi.mock('./api', async (importOriginal) => ({ ...(await importOriginal<object>()), api }));

const user = (id: string) => ({ id, email: `${id}@mantu.com`, name: id, role: 'member' });

let client: QueryClient;
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  api.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

describe('useStaff', () => {
  it('fetches every page, one after the other, and then stops', async () => {
    api
      .mockResolvedValueOnce({ items: [user('a')], nextCursor: '1:A' })
      .mockResolvedValueOnce({ items: [user('b')], nextCursor: '2:B' })
      .mockResolvedValueOnce({ items: [user('c')], nextCursor: null });
    const { result } = renderHook(() => useStaff(), { wrapper });
    await waitFor(() => expect(result.current.items.map((u) => u.id)).toEqual(['a', 'b', 'c']));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(api).toHaveBeenCalledTimes(3);
  });

  it('does not fetch again in a loop when a later page fails', async () => {
    api
      .mockResolvedValueOnce({ items: [user('a')], nextCursor: '1:A' })
      .mockRejectedValue(new ApiError(500, 'internal', 'Something went wrong. Try again.'));
    const { result } = renderHook(() => useStaff(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    // Give any runaway re-fetching time to show itself.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(api).toHaveBeenCalledTimes(2);
    expect(result.current.items.map((u) => u.id)).toEqual(['a']);
  });
});
