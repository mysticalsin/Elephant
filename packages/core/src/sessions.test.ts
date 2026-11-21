import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BASE64URL_256BIT } from './crypto.js';
import type { SessionRecord, SessionStore, SessionUser } from './ports.js';
import {
  SESSION_ABSOLUTE_MS,
  SESSION_IDLE_MS,
  SESSION_TOUCH_INTERVAL_MS,
  createSession,
  resolveSession,
  revokeSession,
  sessionIdHash,
  type SessionDeps,
} from './sessions.js';

const PEPPER = 'test-session-pepper-0123456789abcdef0123456789';
const START = 1_700_000_000_000;
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

class MemorySessionStore implements SessionStore {
  readonly rows = new Map<string, SessionRecord>();
  readonly users = new Map<string, SessionUser>();
  touches = 0;
  lookups = 0;
  create(record: SessionRecord) {
    this.rows.set(record.idHash, { ...record });
    return Promise.resolve();
  }
  findWithUser(idHash: string) {
    this.lookups++;
    const session = this.rows.get(idHash);
    const user = session ? this.users.get(session.userId) : undefined;
    return Promise.resolve(session && user ? { session: { ...session }, user: { ...user } } : null);
  }
  touch(idHash: string, at: number) {
    this.touches++;
    const row = this.rows.get(idHash);
    if (row) row.lastSeenAt = at;
    return Promise.resolve();
  }
  delete(idHash: string) {
    this.rows.delete(idHash);
    return Promise.resolve();
  }
}

function setup() {
  const store = new MemorySessionStore();
  const user: SessionUser = {
    id: 'u1',
    email: 'sam.staff@example.invalid',
    name: 'Sam Staff',
    role: 'member',
    disabledAt: null,
  };
  store.users.set(user.id, user);
  const time = { now: START };
  const deps: SessionDeps = { store, clock: { now: () => time.now }, pepper: PEPPER };
  return { store, user, time, deps };
}

describe('createSession', () => {
  it('returns a 256-bit random cookie value and stores only its HMAC', async () => {
    const { deps, store } = setup();
    const { cookieValue } = await createSession(deps, 'u1', {
      ipPrefix: '1.2.3.0/24',
      userAgent: 'UA',
    });
    expect(cookieValue).toMatch(BASE64URL_256BIT);

    const expectedHash = createHmac('sha256', PEPPER).update(cookieValue).digest('hex');
    expect([...store.rows.keys()]).toEqual([expectedHash]);
    expect(await sessionIdHash(PEPPER, cookieValue)).toBe(expectedHash);
    expect(JSON.stringify([...store.rows.values()])).not.toContain(cookieValue);
  });

  it('sets created, last-seen and the 7-day absolute expiry', async () => {
    const { deps, store } = setup();
    const { expiresAt } = await createSession(deps, 'u1', { ipPrefix: null, userAgent: null });
    expect([...store.rows.values()][0]).toEqual({
      idHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      userId: 'u1',
      createdAt: START,
      lastSeenAt: START,
      expiresAt: START + SESSION_ABSOLUTE_MS,
      ipPrefix: null,
      userAgent: null,
    });
    expect(expiresAt).toBe(START + 7 * 24 * HOUR);
  });

  it('truncates an oversized user agent', async () => {
    const { deps, store } = setup();
    await createSession(deps, 'u1', { ipPrefix: null, userAgent: 'x'.repeat(5000) });
    expect([...store.rows.values()][0]?.userAgent).toHaveLength(256);
  });

  it('issues a different value every time', async () => {
    const { deps } = setup();
    const meta = { ipPrefix: null, userAgent: null };
    const a = await createSession(deps, 'u1', meta);
    const b = await createSession(deps, 'u1', meta);
    expect(a.cookieValue).not.toBe(b.cookieValue);
  });
});

describe('resolveSession', () => {
  const meta = { ipPrefix: null, userAgent: null };

  it('returns the user for a live session (role comes from the live user row)', async () => {
    const { deps, user } = setup();
    const { cookieValue } = await createSession(deps, 'u1', meta);
    expect(await resolveSession(deps, cookieValue)).toEqual({
      user: { id: 'u1', email: 'sam.staff@example.invalid', name: 'Sam Staff', role: 'member' },
    });
    user.role = 'admin';
    expect((await resolveSession(deps, cookieValue))?.user.role).toBe('admin');
  });

  it.each([
    ['', 'empty'],
    ['not-a-token', 'short'],
    ['A'.repeat(44), 'too long'],
    ['!'.repeat(43), 'bad chars'],
  ])('rejects a malformed cookie (%s: %s) without touching the store', async (value) => {
    const { deps, store } = setup();
    expect(await resolveSession(deps, value)).toBeNull();
    expect(store.lookups).toBe(0);
  });

  it('rejects a well-formed but unknown cookie', async () => {
    const { deps } = setup();
    expect(await resolveSession(deps, 'A'.repeat(43))).toBeNull();
  });

  it('rejects a session whose cookie was hashed with another pepper', async () => {
    const { deps } = setup();
    const { cookieValue } = await createSession(deps, 'u1', meta);
    expect(await resolveSession({ ...deps, pepper: `${PEPPER}-rotated` }, cookieValue)).toBeNull();
  });

  it('expires after 8 hours idle and deletes the row', async () => {
    const { deps, store, time } = setup();
    const { cookieValue } = await createSession(deps, 'u1', meta);
    time.now = START + SESSION_IDLE_MS - 1;
    expect(await resolveSession(deps, cookieValue)).not.toBeNull();
    time.now = START + 2 * SESSION_IDLE_MS;
    expect(await resolveSession(deps, cookieValue)).toBeNull();
    expect(store.rows.size).toBe(0);
  });

  it('idle expiry is exactly 8 h since last seen', async () => {
    const { deps, time } = setup();
    const { cookieValue } = await createSession(deps, 'u1', meta);
    time.now = START + 8 * HOUR;
    expect(await resolveSession(deps, cookieValue)).toBeNull();
  });

  it('activity slides the idle window', async () => {
    const { deps, time } = setup();
    const { cookieValue } = await createSession(deps, 'u1', meta);
    for (let i = 1; i <= 5; i++) {
      time.now = START + i * 7 * HOUR;
      expect(await resolveSession(deps, cookieValue), `after ${i * 7} h`).not.toBeNull();
    }
  });

  it('expires 7 days after creation no matter how active', async () => {
    const { deps, store, time } = setup();
    const { cookieValue } = await createSession(deps, 'u1', meta);
    for (time.now = START; time.now < START + SESSION_ABSOLUTE_MS; time.now += 6 * HOUR) {
      expect(await resolveSession(deps, cookieValue)).not.toBeNull();
    }
    time.now = START + SESSION_ABSOLUTE_MS;
    expect(await resolveSession(deps, cookieValue)).toBeNull();
    expect(store.rows.size).toBe(0);
  });

  it('writes last_seen_at at most once per 5 minutes', async () => {
    const { deps, store, time } = setup();
    const { cookieValue } = await createSession(deps, 'u1', meta);
    time.now = START + SESSION_TOUCH_INTERVAL_MS - 1;
    await resolveSession(deps, cookieValue);
    await resolveSession(deps, cookieValue);
    expect(store.touches).toBe(0);

    time.now = START + SESSION_TOUCH_INTERVAL_MS;
    await resolveSession(deps, cookieValue);
    expect(store.touches).toBe(1);
    expect([...store.rows.values()][0]?.lastSeenAt).toBe(START + SESSION_TOUCH_INTERVAL_MS);

    time.now += 4 * MIN;
    await resolveSession(deps, cookieValue);
    expect(store.touches).toBe(1);
    time.now += 1 * MIN;
    await resolveSession(deps, cookieValue);
    expect(store.touches).toBe(2);
  });

  it('rejects and deletes the session of a disabled user', async () => {
    const { deps, store, user } = setup();
    const { cookieValue } = await createSession(deps, 'u1', meta);
    user.disabledAt = START;
    expect(await resolveSession(deps, cookieValue)).toBeNull();
    expect(store.rows.size).toBe(0);
  });
});

describe('revokeSession', () => {
  it('deletes the row; unknown or malformed values are a no-op', async () => {
    const { deps, store } = setup();
    const { cookieValue } = await createSession(deps, 'u1', { ipPrefix: null, userAgent: null });
    await revokeSession(deps, 'garbage');
    await revokeSession(deps, 'A'.repeat(43));
    expect(store.rows.size).toBe(1);
    await revokeSession(deps, cookieValue);
    expect(store.rows.size).toBe(0);
    expect(await resolveSession(deps, cookieValue)).toBeNull();
  });
});
