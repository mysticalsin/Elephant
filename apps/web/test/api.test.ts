import { describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/lib/api';
import { json } from './helpers';

function stubFetch(response: Response | Error | DOMException) {
  const fetchMock = vi.fn(async () => {
    if (!(response instanceof Response)) throw response;
    return response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const lastCall = (fetchMock: ReturnType<typeof stubFetch>) => {
  const [path, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  return { path, init, headers: init.headers as Record<string, string> };
};

describe('api()', () => {
  it('sends the CSRF header and the session cookie on every request, GET included', async () => {
    const fetchMock = stubFetch(json({ ok: true }));
    await api('/api/me');
    const { path, init, headers } = lastCall(fetchMock);
    expect(path).toBe('/api/me');
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('same-origin');
    expect(headers['X-Vision-Request']).toBe('1');
  });

  it('sends a JSON body with the right method and content type', async () => {
    const fetchMock = stubFetch(json({ ok: true }, 202));
    await api('/api/auth/otp/request', { method: 'POST', body: { email: 'a@mantu.com' } });
    const { init, headers } = lastCall(fetchMock);
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"email":"a@mantu.com"}');
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers['X-Vision-Request']).toBe('1');
  });

  it('sends no content type when there is no body', async () => {
    const fetchMock = stubFetch(json({ ok: true }));
    await api('/api/auth/signout', { method: 'POST' });
    expect(lastCall(fetchMock).headers['Content-Type']).toBeUndefined();
  });

  it('returns the parsed JSON body', async () => {
    stubFetch(json({ user: { id: '1' } }));
    await expect(api('/api/me')).resolves.toEqual({ user: { id: '1' } });
  });

  it('returns undefined for an empty body', async () => {
    stubFetch(new Response(null, { status: 204 }));
    await expect(api('/api/x', { method: 'DELETE' })).resolves.toBeUndefined();
  });

  it('turns an AppError body into an ApiError with code, message, details and status', async () => {
    stubFetch(
      json(
        {
          error: {
            code: 'rate_limited',
            message: 'Too many requests',
            details: { retryAfterMs: 5000 },
          },
        },
        429,
      ),
    );
    const err = await api('/api/auth/otp/request', { method: 'POST', body: {} }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({
      status: 429,
      code: 'rate_limited',
      message: 'Too many requests',
      details: { retryAfterMs: 5000 },
    });
  });

  it('falls back to a generic error when the body is not an AppError', async () => {
    stubFetch(new Response('<html>Bad gateway</html>', { status: 502 }));
    const err = await api('/api/x').catch((e: unknown) => e);
    expect(err).toMatchObject({
      status: 502,
      code: 'http_502',
      message: 'Something went wrong. Try again.',
    });
  });

  it('keeps an error code without a message usable', async () => {
    stubFetch(json({ error: { code: 'internal' } }, 500));
    const err = await api('/api/x').catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 500, code: 'internal' });
    expect((err as ApiError).message).not.toBe('');
  });

  it('reports a network failure as code "network"', async () => {
    stubFetch(new TypeError('Failed to fetch'));
    const err = await api('/api/x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 0, code: 'network' });
  });

  it('lets an abort through untouched', async () => {
    stubFetch(new DOMException('aborted', 'AbortError'));
    await expect(api('/api/x')).rejects.toMatchObject({ name: 'AbortError' });
  });
});
