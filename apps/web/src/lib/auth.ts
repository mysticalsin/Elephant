import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Role } from '@vision/core';
import { api, ApiError } from './api';
import { ME_KEY } from './query';

export interface StaffUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

/** The signed-in staff member, or `null` when there is no session. Other failures surface as `error`. */
export async function fetchMe(): Promise<StaffUser | null> {
  try {
    return (await api<{ user: StaffUser }>('/api/me')).user;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return null;
    throw err;
  }
}

export function useMe() {
  return useQuery({ queryKey: ME_KEY, queryFn: fetchMe, staleTime: 5 * 60_000, retry: false });
}

/** Ends the session on the server, then drops every cached answer: nothing of the last user may linger. */
export function useSignOut() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api<{ ok: true }>('/api/auth/signout', { method: 'POST' }),
    onSettled: () => {
      client.clear();
      client.setQueryData(ME_KEY, null);
    },
  });
}

/** Only same-origin relative paths are honoured as a post sign-in destination: no open redirect. */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return '/';
  try {
    const url = new URL(next, 'https://vision.invalid');
    if (url.origin !== 'https://vision.invalid') return '/';
    if (url.pathname === '/sign-in') return '/';
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return '/';
  }
}
