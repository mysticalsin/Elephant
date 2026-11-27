import { env } from 'cloudflare:test';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error Vite ?raw import
import downSql from '../../../packages/db/down/0017_bid_answers.sql?raw';
// @ts-expect-error Vite ?raw import
import upSql from '../../../packages/db/migrations/0017_bid_answers.sql?raw';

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

describe('0017_bid_answers', () => {
  afterAll(async () => {
    await apply(downSql);
    await apply(upSql);
  });

  it('adds the picture, video, and review tables, and its down leaves the bids', async () => {
    expect(
      await names(
        `SELECT name FROM sqlite_master WHERE name IN ('bid_assets', 'bid_reviews') ORDER BY name`,
      ),
    ).toEqual(['bid_assets', 'bid_reviews']);
    await apply(downSql);
    await apply(downSql);
    expect(
      await names(
        `SELECT name FROM sqlite_master WHERE name IN ('bid_assets', 'bid_reviews') ORDER BY name`,
      ),
    ).toEqual([]);
    expect(await names(`SELECT name FROM sqlite_master WHERE name = 'bids'`)).toEqual(['bids']);
    await apply(upSql);
    expect(
      await names(
        `SELECT name FROM sqlite_master WHERE name IN ('bid_assets', 'bid_reviews', 'bids') ORDER BY name`,
      ),
    ).toEqual(['bid_assets', 'bid_reviews', 'bids']);
  });
});
