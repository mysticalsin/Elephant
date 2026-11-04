import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb, devOutbox } from '@vision/db';
import { ORIGIN, testApp, testConfig } from './helpers.js';

const db = createDb(env.DB);

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM dev_outbox').run();
});

async function seed(n: number) {
  for (let i = 0; i < n; i++) {
    await devOutbox.create(db, {
      toEmail: `user${i}@mantu.com`,
      subject: `Subject ${i}`,
      html: `<p>html ${i}</p>`,
      text: `text ${i}`,
      createdAt: 1_700_000_000_000 + i,
    });
  }
}

describe('GET /api/dev/outbox', () => {
  it.each(['development', 'e2e'])(
    'lists the latest 50 messages (newest first, no html) in %s',
    async (environment) => {
      await seed(55);
      const app = testApp({ config: testConfig({ ENVIRONMENT: environment }) });
      const res = await app.request(`${ORIGIN}/api/dev/outbox`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>[];
      expect(body).toHaveLength(50);
      expect(body[0]).toEqual({
        to: 'user54@mantu.com',
        subject: 'Subject 54',
        text: 'text 54',
        createdAt: 1_700_000_000_054,
      });
      expect(body.at(-1)).toMatchObject({ to: 'user5@mantu.com' });
      expect(JSON.stringify(body)).not.toContain('html');
    },
  );

  it('filters by recipient and since before the limit applies', async () => {
    await seed(55);
    const app = testApp();
    const one = await app.request(`${ORIGIN}/api/dev/outbox?to=user0@mantu.com`);
    expect(((await one.json()) as { to: string }[]).map((m) => m.to)).toEqual(['user0@mantu.com']);
    const since = await app.request(`${ORIGIN}/api/dev/outbox?since=1700000000053`);
    expect(((await since.json()) as { to: string }[]).map((m) => m.to)).toEqual([
      'user54@mantu.com',
      'user53@mantu.com',
    ]);
    const none = await app.request(
      `${ORIGIN}/api/dev/outbox?to=user0@mantu.com&since=1700000000001`,
    );
    expect(await none.json()).toEqual([]);
  });

  it('rejects a since that is not epoch milliseconds', async () => {
    const res = await testApp().request(`${ORIGIN}/api/dev/outbox?since=yesterday`);
    expect(res.status).toBe(400);
  });

  it('returns an empty list for an empty outbox', async () => {
    const res = await testApp().request(`${ORIGIN}/api/dev/outbox`);
    expect(await res.json()).toEqual([]);
  });

  it('is not registered in production: 404 and the messages stay private', async () => {
    await seed(1);
    const config = testConfig({
      ENVIRONMENT: 'production',
      APP_ORIGIN: ORIGIN,
      MAILER: 'disabled',
      AI_PROVIDER: 'workers-ai',
      MEDIA_PROVIDER: 'container',
    });
    const res = await testApp({ config }).request(`${ORIGIN}/api/dev/outbox`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: 'not_found', message: 'Not found' } });
  });
});
