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

/** Ends the session on the server, then (on success only) drops every cached answer: nothing of the last user may linger. */
export function useSignOut() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      try {
        await api<{ ok: true }>('/api/auth/signout', { method: 'POST' });
      } catch (err) {
        // 401: the session is already gone, which is what was asked for.
        if (!(err instanceof ApiError && err.status === 401)) throw err;
      }
    },
    // Only a confirmed sign-out forgets the user: on failure the session is still valid, so the interface stays.
    onSuccess: () => {
      client.clear();
      client.setQueryData(ME_KEY, null);
    },
  });
}

/**
 * Only same-origin relative paths are honoured as a post sign-in destination: no open redirect.
 * The path is normalised the way a browser will (dot segments, tabs, backslashes) and the result must
 * still be a single-slash path, so `/.//evil.com` or `/a/..//evil.com` cannot turn into `//evil.com`.
 */
export function safeNext(next: string | null | undefined): string {
  // Browsers drop tabs and newlines inside URLs; strip every control character before judging the value.
  // eslint-disable-next-line no-control-regex
  const raw = (next ?? '').replace(/[\u0000-\u001f\u007f]/g, '');
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return '/';
  try {
    const url = new URL(raw, 'https://vision.invalid');
    if (url.origin !== 'https://vision.invalid') return '/';
    if (url.pathname === '/sign-in') return '/';
    const result = `${url.pathname}${url.search}${url.hash}`;
    return /^\/(?!\/)/.test(result) ? result : '/';
  } catch {
    return '/';
  }
}
