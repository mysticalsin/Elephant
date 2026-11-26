import { env } from 'cloudflare:test';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error Vite ?raw import
import downSql from '../../../packages/db/down/0018_landing_opens.sql?raw';
// @ts-expect-error Vite ?raw import
import upSql from '../../../packages/db/migrations/0018_landing_opens.sql?raw';

function statements(sql: string): string[] {
  return sql
    .split(/--> statement-breakpoint/)
    .map((part) => part.trim())
    .filter((part) => part.replace(/--[^\n]*/g, '').trim() !== '');
}

async function apply(sql: string): Promise<void> {
  for (const statement of statements(sql)) {
    await env.DB.prepare(statement).run();
  }
}

async function names(sql: string): Promise<string[]> {
  const { results } = await env.DB.prepare(sql).all<{ name: string }>();
  return results.map((row) => row.name);
}

describe('0018_landing_opens', () => {
  afterAll(async () => {
    await apply(downSql);
    await apply(upSql);
  });

  it('adds the open log and its down removes only that table', async () => {
    expect(await names(`SELECT name FROM sqlite_master WHERE name = 'landing_opens'`)).toEqual([
      'landing_opens',
    ]);
    await apply(downSql);
    await apply(downSql);
    expect(await names(`SELECT name FROM sqlite_master WHERE name = 'landing_opens'`)).toEqual([]);
    expect(await names(`SELECT name FROM sqlite_master WHERE name = 'bids'`)).toEqual(['bids']);
    await apply(upSql);
    expect(await names(`SELECT name FROM sqlite_master WHERE name = 'landing_opens'`)).toEqual([
      'landing_opens',
    ]);
  });
});
