import { env } from 'cloudflare:test';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error Vite ?raw import
import downSql from '../../../packages/db/down/0016_bids.sql?raw';
// @ts-expect-error Vite ?raw import
import upSql from '../../../packages/db/migrations/0016_bids.sql?raw';

const TABLES = ['bids', 'bid_fields', 'bid_shares'] as const;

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

describe('0016_bids', () => {
  afterAll(async () => {
    await apply(downSql);
    await apply(upSql);
  });

  it('creates only the bid tables and leaves facts, roles and search in place', async () => {
    const body = upSql.replace(/--[^\n]*/g, '');
    expect(body).not.toMatch(/0012|0013|0014|0015/);
    const sectionsBefore = await env.DB.prepare('SELECT count(*) AS n FROM role_sections').first<{
      n: number;
    }>();
    expect(await names(`SELECT name FROM sqlite_master WHERE name = 'knowledge_fts'`)).toEqual([
      'knowledge_fts',
    ]);
    expect(await names(`SELECT name FROM sqlite_master WHERE name = 'company_facts'`)).toEqual([
      'company_facts',
    ]);

    await apply(downSql);
    await apply(downSql);
    expect(
      await names(
        `SELECT name FROM sqlite_master WHERE name IN ('bids', 'bid_fields', 'bid_shares')`,
      ),
    ).toEqual([]);

    await apply(upSql);
    expect(
      await names(
        `SELECT name FROM sqlite_master WHERE name IN ('bids', 'bid_fields', 'bid_shares') ORDER BY name`,
      ),
    ).toEqual([...TABLES].sort());

    await apply(downSql);
    expect(await names(`SELECT name FROM sqlite_master WHERE name = 'company_facts'`)).toEqual([
      'company_facts',
    ]);
    expect(await names(`SELECT name FROM sqlite_master WHERE name = 'knowledge_fts'`)).toEqual([
      'knowledge_fts',
    ]);
    const sectionsAfter = await env.DB.prepare('SELECT count(*) AS n FROM role_sections').first<{
      n: number;
    }>();
    expect(sectionsAfter?.n).toBe(sectionsBefore?.n);
    await apply(upSql);
  });
});
