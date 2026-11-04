import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { afterResponse } from '../src/after-response.js';

type Ctx = ExecutionContext;

function appWith(work: () => Promise<void>, observe: () => void) {
  const app = new Hono();
  app.get('/x', async (c) => {
    await afterResponse(c as never, 'test work', work);
    observe();
    return c.text('ok');
  });
  return app;
}

describe('afterResponse', () => {
  it('does not start the work before the handler has returned: nothing it does can show in the response time', async () => {
    let started = false;
    let startedWhenHandlerReturned: boolean | undefined;
    const pending: Promise<unknown>[] = [];
    const app = appWith(
      async () => {
        started = true;
      },
      () => {
        startedWhenHandlerReturned = started;
      },
    );
    const ctx = {
      waitUntil: (p: Promise<unknown>) => pending.push(p),
      passThroughOnException() {},
    } as unknown as Ctx;
    const res = await app.fetch(new Request('http://vision.test/x'), {}, ctx);
    expect(res.status).toBe(200);
    expect(startedWhenHandlerReturned).toBe(false);
    await Promise.all(pending);
    expect(started).toBe(true);
  });

  it('runs inline when there is no ExecutionContext (tests, Node)', async () => {
    let done = false;
    const app = appWith(
      async () => {
        done = true;
      },
      () => {},
    );
    await app.fetch(new Request('http://vision.test/x'));
    expect(done).toBe(true);
  });

  it('logs a failure by label and error class only, and never surfaces it', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = appWith(
      async () => {
        throw new TypeError('jane@client.com');
      },
      () => {},
    );
    const res = await app.fetch(new Request('http://vision.test/x'));
    expect(res.status).toBe(200);
    expect(spy).toHaveBeenCalledWith('test work failed:', 'TypeError');
    spy.mockRestore();
  });
});
